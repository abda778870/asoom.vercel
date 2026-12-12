import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import CustomerRequestSummary from "../src/components/v2/customer-request-summary";
import type { PortalDraftDto } from "../src/lib/v2/portal-http";

const request: PortalDraftDto = {
  id: "fixture-request",
  revision: 2,
  status: "needs-info",
  rawText: "private original text",
  capabilities: ["edit"],
  imageIds: [],
  intake: {
    name: "طلب تجريبي",
    opensAt: "2026-11-01T00:00:00Z",
    closesAt: "2026-11-30T00:00:00Z",
    state: "open",
  },
  lines: [
    {
      id: "fixture-line",
      name: "private line text",
      quantity: 1,
      imageIds: [],
    },
  ],
};
test("customer summary uses the existing safe DTO and distinguishes unconfirmed edits from server-loaded content", () => {
  const pending = renderToStaticMarkup(
    React.createElement(CustomerRequestSummary, {
      draft: request,
      unsaved: true,
    }),
  );
  assert.match(pending, /بانتظار استكمال البيانات/);
  assert.match(pending, /تعديلات لم يؤكد الخادم حفظها بعد/);
  assert.match(pending, /1 بند/);
  assert.doesNotMatch(
    pending,
    /private original text|private line text|fixture-request/,
  );
  const loaded = renderToStaticMarkup(
    React.createElement(CustomerRequestSummary, {
      draft: request,
      unsaved: false,
    }),
  );
  assert.match(loaded, /تعرضين النسخة المحمّلة من الخادم/);
  assert.match(loaded, /المسودة ليست فاتورة أو دفعة مؤكدة/);
});
test("customer summary does not infer purchase or delivery from unrecognized status and escapes intake text", () => {
  const html = renderToStaticMarkup(
    React.createElement(CustomerRequestSummary, {
      draft: {
        ...request,
        status: "unknown-private-state",
        intake: {
          ...request.intake,
          name: "<script>secret()</script>",
          state: "closed",
        },
      },
      unsaved: false,
    }),
  );
  assert.match(html, /راجعي حالة الطلب أدناه/);
  assert.match(html, /الاستقبال غير مفتوح/);
  assert.doesNotMatch(
    html,
    /<script>|unknown-private-state|تم التسليم|تم الشراء/,
  );
});
