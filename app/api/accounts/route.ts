import { NextRequest, NextResponse } from 'next/server';
import { searchAccounts } from '../../../src/lib/accounts';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get('q')?.trim() || '';

  if (query.length < 2) {
    return NextResponse.json({ data: [], message: 'Enter at least 2 characters.' });
  }

  const data = await searchAccounts(query);
  return NextResponse.json({ data });
}
