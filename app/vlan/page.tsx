'use client';

import { useEffect, useMemo, useState } from 'react';

type ParseResult = { regions: Array<{ name: string; desks: string[] }>; vlans: Array<{ name: string; subnet: string }>; mappings: Array<{ region: string; desk: string; port: string; backupPort: string; hub: string; switchName: string; managementIp: string; interfaceName: string; backupInterface: string; currentVlan: string }>; preview: { layoutRows: number; portRows: number; vlanRows: number }; warnings: string[] };
type RequestLine = { id: number; region: string; desk: string; vlan: string };
type SheetInfo = { fileName: string; sheetName: string; kind: 'switch' | 'layout'; rows: number; headers: string[]; guessedType: string };
type SheetRole = 'layout' | 'port' | 'vlan' | 'ignore';

export default function VlanConverter() {
  const [switchFile, setSwitchFile] = useState<File | null>(null);
  const [layoutFile, setLayoutFile] = useState<File | null>(null);
  const [data, setData] = useState<ParseResult | null>(null);
  const [sheets, setSheets] = useState<SheetInfo[]>([]);
  const [selectedSheets, setSelectedSheets] = useState<string[]>([]);
  const [sheetRoles, setSheetRoles] = useState<Record<string, SheetRole>>({});
  const [requestLines, setRequestLines] = useState<RequestLine[]>([{ id: 1, region: '', desk: '', vlan: '' }]);
  const [message, setMessage] = useState('');
  const [generatedText, setGeneratedText] = useState('');
  const firstLine = requestLines[0];
  const desks = useMemo(() => data?.regions.find((item) => item.name === firstLine.region)?.desks ?? [], [data, firstLine.region]);
  const selectedVlan = data?.vlans.find((item) => item.name === firstLine.vlan);
  const mapping = data?.mappings.find((item) => item.region === firstLine.region && item.desk === firstLine.desk);
  const resolvedLines = requestLines.map((line) => ({
    line,
    mapping: data?.mappings.find((item) => item.region === line.region && item.desk === line.desk),
    vlan: data?.vlans.find((item) => item.name === line.vlan)
  }));

  async function analyse() {
    if (!switchFile || !layoutFile) return setMessage('Please select both the switch/VLAN workbook and the layout workbook.');
    const form = new FormData();
    form.append('files', switchFile); form.append('kinds', 'switch');
    form.append('files', layoutFile); form.append('kinds', 'layout');
    form.append('selectedSheets', JSON.stringify(selectedSheets));
    form.append('sheetRoles', JSON.stringify(sheetRoles));
    setMessage('Reading and analyzing workbooks...');
    const response = await fetch('/api/vlan/parse', { method: 'POST', body: form });
    const body = await response.json();
    if (!response.ok) return setMessage(body.error || 'Unable to read the files.');
    setSheets(body.sheets ?? []);
    if (!selectedSheets.length) {
      setSelectedSheets((body.sheets ?? []).map((sheet: SheetInfo) => `${sheet.fileName}::${sheet.sheetName}`));
      setSheetRoles(Object.fromEntries((body.sheets ?? []).map((sheet: SheetInfo) => {
        const guessed = sheet.guessedType === 'port' || sheet.guessedType === 'vlan' ? sheet.guessedType : sheet.kind === 'layout' ? 'layout' : 'ignore';
        return [`${sheet.fileName}::${sheet.sheetName}`, guessed];
      })));
    }
    setData(body.data);
    setRequestLines([{ id: 1, region: body.data.regions[0]?.name || '', desk: '', vlan: body.data.vlans[0]?.name || '' }]);
    setMessage('Data detected. Select a region, desk number, and target VLAN.');
  }

  async function generateRequest() {
    if (!data) return;
    const incomplete = resolvedLines.filter(({ line, mapping, vlan }) => !line.region || !line.desk || !line.vlan || !mapping || !vlan);
    if (incomplete.length) return setMessage(`${incomplete.length} row(s) are incomplete or could not be mapped to a port.`);
    const lines = resolvedLines.map(({ mapping: found, vlan: target }) => `${found?.managementIp || 'N/A'} ${found?.switchName || 'N/A'} - Port : ${found?.interfaceName?.replace(/^Port\s+/i, '') || found?.port || 'N/A'} convert to vlan : ${target?.subnet || 'N/A'}`);
    const text = lines.join('\n');
    setGeneratedText(text);
    await navigator.clipboard?.writeText(text).catch(() => undefined);
    setMessage('Request content created and copied to the clipboard.');
  }

  // The preview button was kept for the original single-line flow. Redirect
  // that action to the multi-line generator so every action produces all rows.
  useEffect(() => {
    if (message.includes('Convert port')) void generateRequest();
  }, [message]);

  return <main className="vlan-page">
    <header className="brand-header">
      <span className="logo-frame"><img src="/concentrix-logo.png" alt="Concentrix" className="brand-logo" /></span>
      <div><strong>License Lookup</strong><span>Internal directory</span></div>
    </header>
    <nav className="tool-nav"><a href="/">License Lookup</a><a className="active" href="/vlan">VLAN Converter</a></nav>
    <section className="vlan-hero"><span className="eyebrow"><span className="eyebrow-dot" /> IT HELPDESK AUTOMATION</span><h1>Convert <span>VLAN</span> faster.</h1><p className="muted">Automatically identify the port, switch, and subnet from a desk number to create a VLAN conversion request.</p></section>
      <section className="vlan-panel">
      <div className="panel-title"><div><span className="section-kicker">STEP 01</span><h2>Import 2 data files</h2></div><span className="file-count">{[switchFile, layoutFile].filter(Boolean).length}/2 files</span></div>
      <p className="panel-help">Import the switch/VLAN workbook and the floor layout workbook. Both files are processed together to map desks to ports correctly.</p>
      <div className="file-grid"><label className="file-drop"><span>01 · SWITCH + VLAN WORKBOOK</span><input type="file" accept=".xlsx,.xls,.xlsb,.csv" onChange={(event) => setSwitchFile(event.target.files?.[0] || null)} /><b>{switchFile?.name || 'Choose switch workbook'}</b></label><label className="file-drop"><span>02 · FLOOR LAYOUT WORKBOOK</span><input type="file" accept=".xlsx,.xls,.xlsb,.csv" onChange={(event) => setLayoutFile(event.target.files?.[0] || null)} /><b>{layoutFile?.name || 'Choose layout workbook'}</b></label></div>
      <button onClick={analyse} disabled={!switchFile || !layoutFile}>Read and map data <span>→</span></button>
      {sheets.length > 0 && <div className="sheet-picker"><div className="panel-title"><div><span className="section-kicker">SHEET FILTER</span><h3>Select sheets and roles</h3></div><button className="secondary-button" onClick={() => setSelectedSheets(sheets.map((sheet) => `${sheet.fileName}::${sheet.sheetName}`))}>Select all</button></div><p className="panel-help">Select the sheets to use and assign their roles. The parser will use these roles instead of guessing.</p>{sheets.map((sheet) => { const id = `${sheet.fileName}::${sheet.sheetName}`; const role = sheetRoles[id] || (sheet.kind === 'layout' ? 'layout' : sheet.guessedType as SheetRole); return <div className="sheet-option" key={id}><input type="checkbox" checked={selectedSheets.includes(id)} onChange={(event) => setSelectedSheets((current) => event.target.checked ? [...current, id] : current.filter((item) => item !== id))} /><span><b>{sheet.sheetName}</b><small>{sheet.fileName} · {sheet.rows} rows · header: {sheet.headers.join(', ') || 'no header'}</small></span><select className="sheet-role" value={role} onChange={(event) => setSheetRoles((current) => ({ ...current, [id]: event.target.value as SheetRole }))}><option value="ignore">Ignore</option><option value="layout">Layout</option><option value="port">Port / Switch</option><option value="vlan">VLAN / Subnet</option></select></div>; })}<button onClick={analyse} disabled={!selectedSheets.length}>Analyze selected sheets <span>→</span></button></div>}
      {message && <p className="vlan-message">{message}</p>}
    </section>
    {data && <>
      <section className="vlan-panel selection-panel"><div className="panel-title"><div><span className="section-kicker">STEP 02</span><h2>Create multiple conversion requests</h2></div><button className="secondary-button" onClick={() => setRequestLines((lines) => [...lines, { id: Date.now(), region: firstLine.region, desk: '', vlan: firstLine.vlan }])}>+ Add row</button></div><div className="request-lines">{requestLines.map((line, index) => <div className="request-line" key={line.id}><span className="line-number">{index + 1}</span><label>Region / floor<select value={line.region} onChange={(event) => setRequestLines((lines) => lines.map((item) => item.id === line.id ? { ...item, region: event.target.value, desk: '' } : item))}><option value="">Select region</option>{data.regions.map((item) => <option key={item.name}>{item.name}</option>)}</select></label><label>Desk number<select value={line.desk} onChange={(event) => setRequestLines((lines) => lines.map((item) => item.id === line.id ? { ...item, desk: event.target.value } : item))}><option value="">Select desk</option>{(data.regions.find((item) => item.name === line.region)?.desks ?? []).map((item) => <option key={item}>{item}</option>)}</select></label><label>Target VLAN<select value={line.vlan} onChange={(event) => setRequestLines((lines) => lines.map((item) => item.id === line.id ? { ...item, vlan: event.target.value } : item))}><option value="">Select VLAN</option>{data.vlans.map((item) => <option key={item.name}>{item.name}</option>)}</select></label>{requestLines.length > 1 && <button className="remove-line" onClick={() => setRequestLines((lines) => lines.filter((item) => item.id !== line.id))}>×</button>}</div>)}</div><div className="vlan-output"><span className="section-kicker">PREVIEW</span><p>Mapping information is automatically loaded from the Layout and PORT HUB.</p><div><b>{firstLine.region || '—'}</b><b>Desk {firstLine.desk || '—'}</b><b>Port {mapping?.port || '—'} / backup {mapping?.backupPort || '—'}</b><b>{mapping?.switchName || 'Switch not mapped'}</b><b>{selectedVlan?.name || '—'}</b><span>{selectedVlan?.subnet || 'No subnet'}</span></div>{mapping && <p className="mapping-note">Current VLAN: {mapping.currentVlan || 'Unknown'} · Hub: {mapping.hub || 'Unknown'} · Management IP: {mapping.managementIp || 'Unknown'} · Interface: {mapping.interfaceName || 'Unknown'} / backup {mapping.backupInterface || 'Unknown'}</p>}<button disabled={!firstLine.region || !firstLine.desk || !firstLine.vlan || !mapping} onClick={() => setMessage(`Request created: Convert port ${mapping?.port || '—'} (backup ${mapping?.backupPort || '—'}) on switch ${mapping?.switchName || '—'} to VLAN ${firstLine.vlan} (${selectedVlan?.subnet || 'no subnet'}).`)}>Create request content <span>↗</span></button></div></section>
      {data.warnings.length > 0 && <div className="vlan-warning">{data.warnings.map((warning) => <div key={warning}>⚠ {warning}</div>)}</div>}
      <button className="generate-request-button" disabled={!requestLines.every((line) => line.region && line.desk && line.vlan)} onClick={generateRequest}>Create Summary &amp; Description for {requestLines.length} row(s) <span>↗</span></button>
      {generatedText && <div className="generated-request"><div className="panel-title"><div><span className="section-kicker">OUTPUT</span><h3>Summary &amp; Description</h3></div><button className="secondary-button" onClick={() => navigator.clipboard?.writeText(generatedText)}>Copy again</button></div><textarea value={generatedText} readOnly /></div>}
      <div className="vlan-stats"><span>Layout rows <b>{data.preview.layoutRows}</b></span><span>Port rows <b>{data.preview.portRows}</b></span><span>VLAN rows <b>{data.preview.vlanRows}</b></span></div>
    </>}
  </main>;
}
