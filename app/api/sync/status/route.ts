import { NextResponse } from 'next/server';
import { getSyncStatus } from '../../../../src/lib/accounts';

export const runtime = 'nodejs';

export async function GET() {
  const data = await getSyncStatus();
  return NextResponse.json({ data });
}
