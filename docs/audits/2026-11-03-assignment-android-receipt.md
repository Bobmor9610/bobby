# Assignment notification received on Android — 2026-11-03

The owner logged into the isolated Staging handset account and enabled browser notifications. The test then exercised one real automatic assignment and its actual Queue/Web Push delivery. The owner explicitly confirmed that the notification appeared in Android system notifications, rather than only the website notification list.

## Evidence

- Approved Staging target only: Supabase vujcasxqmzltfmstijwu and tarkeeb-pro-edge-api-staging. No Production resources or installed VPS service were changed.
- Account27, manager18, one canonical Dammam area policy, order/device caps1, one synthetic order3052, request `PHONE-TEST-424e350f`.
- Before sending, the SQL fence checked exact order/actor, policy/settings/identity versions, Riyadh date, manager ownership/status/coverage and the exact two subscriptions owned by the test account. No enabled FCM recipient existed.
- One authenticated internal HTTP request returned200 and committed one assignment to manager18. Durable outgoing/received/committed receipts were retained; no resend or extra page occurred.
- Actual outbox3010 finished delivered on attempt1. Web Push reported two recipients: one accepted send and one invalid recipient; FCM had no recipients. This provider result alone was not treated as physical receipt.
- Payload title: `تم إسناد طلب جديد`. Body: `تم إسناد الطلب PHONE-TEST-424e350f`.
- The owner answered the explicit device question with `ظهر ضمن إشعارات أندرويد`. That owner observation establishes the physical-receipt part of this scoped test.

SQL automation eligibility was disabled and both assignment flags closed immediately after sending; the app remained available briefly to inspect the phone notification. After owner confirmation, APP was also closed and the empty Queue paused for exact owned cleanup. The browser registered a replacement subscription during the window; cleanup reconciled its account, Auth link and creation time, recorded its exact ID, and removed only the owned registrations. A first cleanup transaction rejected the changed ID set and rolled back before the reviewed reconciliation; it did not send another notification.

## Cleanup status

Assignment cleanup verified orders/policies/outboxes/runs/pages/owned subscriptions all0; exact settings value/timestamp, disabled guard/identity and null coordinator restored. Policy version advanced monotonically to38; identity version10. Immutable audit identities remain inactive. Temporary Auth user and refresh sessions were removed; the manager profile/workspace role were deleted, while inactive public user27 and the separate inactive admin actor remain as audit identities. The ignored .env.e2e.handset credential file was deleted. Final SQL inspection confirmed orders/policies/active users/Auth users/import jobs all0. Final provider inspection at 12:27 Asia/Riyadh confirmed all three APP/policy flags=false, no cron, and the original empty Queue unpaused with delay0 and retention86400. Closed Worker version: ca9d0d92-f106-4e0e-839d-a3163f752b04. No application source or schema changed in this slice; previous source verification remained 1355 passing Worker tests.

Private evidence: `.superpowers/stage6-excel-vps/handset-assignment-ledger.json`, `handset-ledger.json`, `handset-login-evidence.json`. No endpoint keys, passwords, backend secrets or real customer data belong in this report.

The observed scope is one synthetic manager/order, Android browser Web Push and an owner-confirmed system notification. It is not evidence of Android native FCM receipt, broader handset compatibility or production capacity. Guide wording approval and a concrete operational activation scope/caps remain separate owner decisions.
