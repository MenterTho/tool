import * as XLSX from 'xlsx';

type Row = Record<string, unknown>;

export type VlanParseResult = {
  regions: Array<{ name: string; desks: string[] }>;
  vlans: Array<{ name: string; subnet: string }>;
  mappings: Array<{ region: string; desk: string; port: string; backupPort: string; hub: string; switchName: string; managementIp: string; interfaceName: string; backupInterface: string; currentVlan: string }>;
  preview: { layoutRows: number; portRows: number; vlanRows: number };
  warnings: string[];
};
export type VlanSheetInfo = { fileName: string; sheetName: string; kind: 'switch' | 'layout'; rows: number; headers: string[]; guessedType: 'layout' | 'port' | 'vlan' };

type InputFile = { name: string; buffer: Buffer; kind?: 'switch' | 'layout' };
export type SheetRole = 'layout' | 'port' | 'vlan' | 'ignore';
type WorkbookSheet = { fileName: string; sheetName: string; kind?: InputFile['kind']; rows: Row[]; matrix: unknown[][] };

const clean = (value: unknown) => String(value ?? '').trim();
const key = (value: unknown) => clean(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
const pairedPort = (port: string) => {
  const match = port.match(/^(.*?)(\d+)$/);
  if (!match) return '';
  const number = Number(match[2]);
  return `${match[1]}${number % 2 === 0 ? number - 1 : number + 1}`;
};

function rowsFromWorkbook(file: InputFile) {
  const workbook = XLSX.read(file.buffer, { type: 'buffer', cellDates: false });
  return workbook.SheetNames.flatMap((sheetName): WorkbookSheet[] => {
    const worksheet = workbook.Sheets[sheetName];
    return [{ fileName: file.name, sheetName, kind: file.kind, rows: rowsFromSheet(worksheet), matrix: XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: '' }) }];
  });
}

function rowsFromSheet(sheet: XLSX.WorkSheet): Row[] {
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  const vocabulary = ['desk', 'table', 'seat', 'workstation', 'position', 'port', 'switch', 'vlan', 'subnet', 'interface', 'management', 'ip'];
  let headerIndex = -1;
  let bestScore = 0;
  matrix.slice(0, 30).forEach((row, index) => {
    const score = row.reduce<number>((total, cell) => {
      const normalized = key(cell);
      return total + (vocabulary.some((word) => normalized.includes(word)) ? 1 : 0);
    }, 0);
    if (score > bestScore) {
      bestScore = score;
      headerIndex = index;
    }
  });
  if (headerIndex < 0) return XLSX.utils.sheet_to_json<Row>(sheet, { defval: '' });

  const headers = (matrix[headerIndex] || []).map((header, index) => clean(header) || `Column ${index + 1}`);
  return matrix.slice(headerIndex + 1).map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ''])) as Row)
    .filter((row) => Object.values(row).some((item) => clean(item)));
}

function value(row: Row, aliases: string[]) {
  const wanted = aliases.map(key);
  const entry = Object.entries(row).find(([name, item]) => wanted.includes(key(name)) && clean(item));
  return clean(entry?.[1]);
}

function classify(sheetName: string, rows: Row[]) {
  const text = `${sheetName} ${Object.keys(rows[0] || {}).join(' ')}`.toLowerCase();
  if (text.includes('all vlan') || (text.includes('vlan') && text.includes('subnet'))) return 'vlan';
  if (text.includes('port hub') || text.includes('switch') || (text.includes('port') && text.includes('48'))) return 'port';
  return 'layout';
}

const numberKey = (value: unknown) => {
  const source = clean(value);
  const dMatch = source.match(/D\s*0*(\d+)/i);
  if (dMatch) return String(Number(dMatch[1]));
  const match = source.match(/\d+/);
  return match ? String(Number(match[0])) : '';
};

function layoutPortCodes(value: unknown) {
  return clean(value).match(/R\s*\d+\s*-?\s*D\s*\d+/gi)?.map((item) => item.toUpperCase().replace(/\s+/g, '').replace(/(R\d+)-?D(\d+)/, '$1-D$2')) || [];
}

function extractGridMappings(sheetName: string, matrix: unknown[][]) {
  const portCells = new Map<string, Array<{ row: number; port: string }>>();
  matrix.forEach((row, rowIndex) => row.forEach((cell, columnIndex) => {
    const ports = layoutPortCodes(cell);
    if (!ports.length) return;
    const entries = portCells.get(String(columnIndex)) || [];
    entries.push({ row: rowIndex, port: ports.join('/') });
    portCells.set(String(columnIndex), entries);
  }));
  const mappings: Array<{ region: string; desk: string; port: string; backupPort: string; hub: string; switchName: string; managementIp: string; interfaceName: string; backupInterface: string; currentVlan: string }> = [];
  matrix.forEach((row, rowIndex) => row.forEach((cell, columnIndex) => {
    const desk = clean(cell);
    if (!/^\d{1,4}$/.test(desk)) return;
    const nextPort = (portCells.get(String(columnIndex)) || []).find((item) => item.row > rowIndex && item.row - rowIndex <= 45);
    if (!nextPort) return;
    const ports = layoutPortCodes(nextPort.port);
    if (!ports.length) return;
    mappings.push({ region: sheetName, desk: String(Number(desk)), port: ports[0], backupPort: ports[1] || '', hub: '', switchName: '', managementIp: '', interfaceName: '', backupInterface: '', currentVlan: '' });
  }));
  return [...new Map(mappings.map((item) => [`${item.region}::${item.desk}`, item])).values()];
}

type HubPort = { switchName: string; managementIp: string; interfaceName: string; currentVlan: string };

function extractHubPorts(matrix: unknown[][]) {
  const result = new Map<string, HubPort>();
  const sectionStarts = matrix.map((row, index) => row.some((cell) => key(cell) === 'swsn') ? index : -1).filter((index) => index >= 0);
  sectionStarts.forEach((start, sectionIndex) => {
    const end = sectionStarts[sectionIndex + 1] ?? matrix.length;
    const physicalByColumn = new Map<number, string>();
    [start + 1, start + 2].forEach((rowIndex) => (matrix[rowIndex] || []).forEach((cell, columnIndex) => {
      const physical = numberKey(cell);
      if (physical) physicalByColumn.set(columnIndex, physical);
    }));
    let managementIp = '';
    let switchName = '';
    for (let rowIndex = start + 3; rowIndex < end; rowIndex += 1) {
      const row = matrix[rowIndex] || [];
      const first = clean(row[0]);
      if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(first)) managementIp = first;
      else if (/s\/n/i.test(first)) switchName = first.replace(/^s\/n\s*:\s*/i, '').trim();
      const rowVlan = first && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(first) && !/s\/n/i.test(first) ? first : '';
      row.forEach((cell, columnIndex) => {
        const patchNumber = numberKey(cell);
        const physical = physicalByColumn.get(columnIndex);
        if (!patchNumber || !physical) return;
        if (!result.has(patchNumber)) result.set(patchNumber, { switchName, managementIp, interfaceName: `Port ${physical}`, currentVlan: rowVlan });
      });
    }
  });
  return result;
}

function extractInlineVlans(matrix: unknown[][]) {
  const result: Row[] = [];
  matrix.forEach((row) => row.forEach((cell, columnIndex) => {
    const name = clean(cell);
    const adjacent = clean(row[columnIndex + 1]);
    const subnet = adjacent.match(/(?:\d{1,3}\.){3}\d{1,3}\/\d{1,2}/)?.[0] || '';
    if (!name || !subnet || /^\d+$/.test(name) || /^(port|sw s\/n|rack|collection|cctv|support|wifi)$/i.test(name)) return;
    result.push({ Account: name, 'OfficeHouze New Subnet': subnet });
  }));
  return result;
}

export function parseVlanWorkbooks(files: InputFile[], selectedSheets?: string[], sheetRoles?: Record<string, SheetRole>): VlanParseResult {
  const selected = selectedSheets?.length ? new Set(selectedSheets) : undefined;
  const sheets = files.flatMap((file) => rowsFromWorkbook(file)).filter((sheet) => !selected || selected.has(`${sheet.fileName}::${sheet.sheetName}`));
  const roleOf = (sheet: { fileName: string; sheetName: string; rows: Row[]; kind?: InputFile['kind'] }) => sheetRoles?.[`${sheet.fileName}::${sheet.sheetName}`] || (sheet.kind === 'layout' ? 'layout' : classify(sheet.sheetName, sheet.rows));
  const layoutSheets = sheets.filter((sheet) => roleOf(sheet) === 'layout');
  const portSheets = sheets.filter((sheet) => roleOf(sheet) === 'port');
  const portRows = portSheets.flatMap(({ rows }) => rows);
  const vlanRows = [
    ...sheets.filter((sheet) => roleOf(sheet) === 'vlan').flatMap(({ rows }) => rows),
    ...portSheets.flatMap((sheet) => extractInlineVlans(sheet.matrix))
  ];
  const warnings: string[] = [];
  const hubPortsBySheet = new Map<string, Map<string, HubPort>>();
  portSheets.forEach((sheet) => hubPortsBySheet.set(sheet.sheetName.toLowerCase(), extractHubPorts(sheet.matrix)));
  const gridMappings = layoutSheets.flatMap((sheet) => extractGridMappings(sheet.sheetName, sheet.matrix));

  const regions = gridMappings.length
    ? [...new Set(gridMappings.map((item) => item.region))].map((name) => ({ name, desks: gridMappings.filter((item) => item.region === name).map((item) => item.desk).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) }))
    : layoutSheets.map(({ sheetName, rows }) => ({
      name: sheetName,
      desks: [...new Set(rows.map((row) => value(row, ['desk', 'desk number', 'desk no', 'desk id', 'table', 'table number', 'seat', 'seat number', 'workstation', 'workstation number', 'position', 'position no', 'bàn', 'số bàn', 'mã bàn'])).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    })).filter((region) => region.desks.length);

  const vlanCandidates: Array<[string, { name: string; subnet: string }]> = vlanRows.map((row) => {
    const name = value(row, ['account', 'account name', 'vlan', 'vlan id', 'vlan no', 'vlan number', 'vlan name', 'network', 'project', 'dự án']);
    return [name.toLowerCase(), { name, subnet: value(row, ['officehouze new subnet', 'new subnet', 'subnet', 'subnet mask', 'subnet vlan', 'network subnet', 'network address', 'ip subnet', 'ip range']) }] as [string, { name: string; subnet: string }];
  }).filter(([name]) => name);
  const vlans = [...new Map<string, { name: string; subnet: string }>(vlanCandidates.map(([name, item]) => [name, item] as const)).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  const normalizedPorts = portRows.map((row) => ({
    port: value(row, ['port', 'port id', 'port code', 'port name', 'port number', 'port no', 'port #', 'switch port', 'physical port', 'cổng', 'mã port']),
    hub: value(row, ['port hub', 'hub', 'patch panel']),
    switchName: value(row, ['switch', 'switch name', 'switch hostname']),
    managementIp: value(row, ['management ip', 'management address', 'switch ip', 'ip management', 'mgmt ip', 'mgmt address']),
    interfaceName: value(row, ['interface', 'interface id', 'interface number', 'physical interface', 'interface name']),
    currentVlan: value(row, ['vlan', 'current vlan', 'old vlan'])
  }));
  const tabularMappings = layoutSheets.flatMap(({ sheetName, rows }) => rows.map((row) => {
    const port = value(row, ['port', 'port id', 'port code', 'port name', 'port number', 'port no', 'network port', 'switch port', 'physical port', 'cổng', 'mã port']);
    const hub = value(row, ['port hub', 'hub', 'patch panel']);
    const match = normalizedPorts.find((item) => item.port && item.port === port && (!hub || !item.hub || item.hub.toLowerCase() === hub.toLowerCase()));
    const backup = normalizedPorts.find((item) => item.port === pairedPort(port) && (!hub || !item.hub || item.hub.toLowerCase() === hub.toLowerCase()));
    return {
      region: sheetName,
      desk: value(row, ['desk', 'desk number', 'desk no', 'desk id', 'table', 'table number', 'seat', 'seat number', 'workstation', 'workstation number', 'position', 'position no', 'bàn', 'số bàn', 'mã bàn']),
      port,
      backupPort: backup?.port || pairedPort(port),
      hub: hub || match?.hub || '',
      switchName: value(row, ['switch', 'switch name']) || match?.switchName || '',
      managementIp: value(row, ['management ip', 'switch ip', 'ip management', 'mgmt ip']) || match?.managementIp || backup?.managementIp || '',
      interfaceName: value(row, ['interface', 'physical interface', 'interface name']) || match?.interfaceName || '',
      backupInterface: backup?.interfaceName || '',
      currentVlan: value(row, ['vlan', 'current vlan', 'old vlan']) || match?.currentVlan || ''
    };
  })).filter((item) => item.desk);
  const mappings = gridMappings.length ? gridMappings.map((item) => {
    const floor = item.region.match(/^(\dF)/i)?.[1].toLowerCase();
    const hubName = [...hubPortsBySheet.keys()].find((name) => name.includes(floor || '')) || '';
    const hubPorts = hubPortsBySheet.get(hubName);
    const main = hubPorts?.get(numberKey(item.port));
    const backup = hubPorts?.get(numberKey(item.backupPort));
    return { ...item, hub: hubName.toUpperCase(), switchName: main?.switchName || '', managementIp: main?.managementIp || '', interfaceName: main?.interfaceName || '', backupInterface: backup?.interfaceName || '', currentVlan: main?.currentVlan || '' };
  }) : tabularMappings;

  if (!regions.length) warnings.push('Could not detect the Layout sheet or desk-number column.');
  if (!portRows.length) warnings.push('Could not detect the 48-port PORT HUB workbook or switch/port columns.');
  if (!vlans.length) warnings.push('Could not detect the ALL VLAN sheet or VLAN/subnet columns.');

  if (!mappings.some((item) => item.port)) warnings.push('Could not map floor ports from the Layout; check the desk-number block and R*-D* port-code block.');
  return { regions, vlans, mappings, preview: { layoutRows: layoutSheets.reduce((sum, item) => sum + item.rows.length, 0), portRows: portRows.length, vlanRows: vlanRows.length }, warnings };
}

export function inspectVlanWorkbooks(files: InputFile[]): VlanSheetInfo[] {
  return files.flatMap((file) => rowsFromWorkbook(file).map((sheet) => ({
    fileName: sheet.fileName,
    sheetName: sheet.sheetName,
    kind: file.kind || 'switch',
    rows: sheet.rows.length,
    headers: Object.keys(sheet.rows[0] || {}).slice(0, 12),
    guessedType: classify(sheet.sheetName, sheet.rows)
  })));
}
