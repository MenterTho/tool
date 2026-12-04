import { NextResponse } from 'next/server';
import { inspectVlanWorkbooks, parseVlanWorkbooks } from '../../../../src/lib/vlan-parser';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const files = form.getAll('files').filter((item): item is File => item instanceof File);
    const kinds = form.getAll('kinds').map(String);
    const selectedSheets = JSON.parse(String(form.get('selectedSheets') || '[]')) as string[];
    const sheetRoles = JSON.parse(String(form.get('sheetRoles') || '{}')) as Record<string, 'layout' | 'port' | 'vlan' | 'ignore'>;
    if (!files.length) return NextResponse.json({ error: 'Please select an Excel file.' }, { status: 400 });
    if (files.length < 2) return NextResponse.json({ error: 'Please import both files: the switch/VLAN workbook and the layout workbook.' }, { status: 400 });
    const inputs = await Promise.all(files.map(async (file, index) => ({ name: file.name, kind: kinds[index] === 'layout' ? 'layout' as const : 'switch' as const, buffer: Buffer.from(await file.arrayBuffer()) })));
    const sheets = inspectVlanWorkbooks(inputs);
    const result = parseVlanWorkbooks(inputs, selectedSheets.length ? selectedSheets : undefined, sheetRoles);
    return NextResponse.json({ data: result, sheets });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to read the Excel files.' }, { status: 400 });
  }
}
