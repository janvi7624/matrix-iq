import { db } from './db';
import { pageRead } from './pageRead';
import { requestMemo } from './requestMemo';

// users.id for a username in the current organisation (the tenant hooks add
// the organisation filter exactly as for any db.User query). The same lookup
// used to run ~5 times inside one dashboard request from different stores;
// memoised per request (lib/requestMemo.ts) — a username's id cannot change
// mid-request, and nothing is carried over to the next request. Requests a page
// makes at the same moment share the running lookup (lib/pageRead.ts).
export async function userIdByUsername(username: string): Promise<string | null> {
  if (!username) return null;
  return requestMemo(`userId:${username}`, () => pageRead('user-id', username, async () => {
    const row = await db.User.findOne({ where: { username } as never, attributes: ['id'] });
    return row ? (row.get('id') as string) : null;
  }));
}
