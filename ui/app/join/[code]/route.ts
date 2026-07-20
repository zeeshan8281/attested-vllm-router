import { NextRequest, NextResponse } from "next/server";

// Referral attribution entry point. /join/<code> records the referrer in a first-touch cookie,
// then sends the visitor to sign in. On first GitHub sign-in the auth layer reads this cookie and
// writes referred_by (immutable). First-touch: we don't overwrite an existing ref cookie.
const COOKIE = "ha_ref";
const THIRTY_DAYS = 60 * 60 * 24 * 30;

export async function GET(req: NextRequest, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const res = NextResponse.redirect(new URL("/?ref=1", req.url));
  const clean = code.replace(/[^a-z0-9]/gi, "").slice(0, 12);
  if (clean && !req.cookies.get(COOKIE)) {
    res.cookies.set(COOKIE, clean, { maxAge: THIRTY_DAYS, httpOnly: true, sameSite: "lax", path: "/" });
  }
  return res;
}
