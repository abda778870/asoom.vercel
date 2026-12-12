import { operationsHttp } from "@/lib/operations/http";
export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";
export const revalidate = 0;
async function handle(
  request: Request,
  context: { params: Promise<{ segments: string[] }> },
) {
  return operationsHttp(request, (await context.params).segments);
}
export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const OPTIONS = handle;
