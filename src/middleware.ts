import { NextResponse, type NextRequest } from "next/server";
/** Isolated-preview firewall: legacy cloud endpoints must never be reachable from this preview.
 * No effect on the original application when the explicit local-only preview switch is off.
 */
export function middleware(request: NextRequest) {
  const isolated =
    process.env.ASOOM_INTEGRATION_PREVIEW === "1" &&
    !process.env.VERCEL &&
    process.env.VERCEL_ENV !== "production";
  if (
    isolated &&
    request.nextUrl.pathname !== "/api/operations" &&
    !request.nextUrl.pathname.startsWith("/api/operations/")
  ) {
    return NextResponse.json(
      {
        error:
          "هذه معاينة معزولة؛ مسارات مزودي النظام الأصلي غير متاحة هنا ولم تُغيّر إعداداتها.",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  return NextResponse.next();
}
export const config = { matcher: ["/api/:path*"] };
