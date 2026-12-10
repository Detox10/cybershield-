import { NextResponse } from 'next/server';
import { ServerDB } from '@/lib/serverDb';

export async function GET() {
  try {
    const scans = await ServerDB.getScans();
    return NextResponse.json(scans);
  } catch (err) {
    return NextResponse.json([], { status: 500 });
  }
}
