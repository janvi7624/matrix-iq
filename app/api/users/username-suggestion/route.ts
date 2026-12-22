import { NextRequest, NextResponse } from 'next/server';
import { Op } from 'sequelize';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { db } from '@/lib/db';
import { currentOrgSlugForUsernames } from '@/lib/tenant/orgUsername';
import { suggestUsername } from '@/lib/usernameSuggest';

// GET ?name=Full Name -> { username: "nanta.ravi.sharma" }, unique (adds 2, 3… if taken).
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const name = (request.nextUrl.searchParams.get('name') || '').slice(0, 120);
    const base = suggestUsername((await currentOrgSlugForUsernames()) || 'nanta', name);
    if (!base) return NextResponse.json({ username: '' });
    const taken = new Set(
      (
        await db.User.findAll({
          where: { username: { [Op.iLike]: `${base}%` } } as never,
          attributes: ['username'],
          paranoid: false
        })
      ).map((u) => String(u.get('username')).toLowerCase())
    );
    let username = base;
    for (let i = 2; taken.has(username); i++) username = `${base}${i}`;
    return NextResponse.json({ username });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
