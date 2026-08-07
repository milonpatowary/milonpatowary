# Milon Patowary

**Full-stack developer — 10+ years shipping SaaS, web applications and mobile wrappers.**
Founder of [Zexabit Technology Ltd](https://github.com/zexabit-tech) (United Kingdom).

I build multi-tenant systems that other businesses run their operations on, and I stay with them
afterwards — releases, monitoring, incident response, and the maintenance that keeps a platform healthy
after launch.

`Node.js` · `React` · `Next.js` · `MongoDB`

---

## What I do for B2B clients

**Multi-tenant SaaS platforms**
White-label architecture where one codebase serves many client brands: per-tenant domains, branding,
configuration and data isolation. Getting tenant scope right is the difference between a platform and an
incident — every query is scoped at the filter, not after the fact.

**High-integrity transactional systems**
Ledger-backed balance operations that are idempotent, safe to retry, and reconcilable. Atomic guarded
updates, append-only audit trails, exactly-once processing, and automated reconciliation that catches
drift instead of waiting for a customer to report it.

**Secure API and third-party integration**
Signed requests, replay protection, webhook verification, and callback receivers that behave correctly
under retries and partial failure. Vendor APIs are treated as hostile: validated, bounded, and never
trusted to be available.

**Production infrastructure and reliability**
Deployment, reverse proxying, process management, caching, scheduled jobs, and off-site restore-tested
backups. Systems designed so that losing any single machine is an inconvenience, not an outage.

**Security and access control**
Role-based and hierarchical permission models, least-privilege credentials, secret hygiene, tenant
isolation, and closing the whole class of access bugs rather than the one that was reported.

**Data platforms and automation**
Reporting pipelines, AI-assisted analysis, and automation that removes manual steps from operational
workflows.

---

## Technical depth

**Backend** · Node.js · Express · REST APIs · WebSockets · background workers · cron and scheduled jobs
**Data** · MongoDB (aggregation pipelines, indexing, schema design at scale) · Redis · SQL
**Frontend** · React · Next.js · Vite · TypeScript · Tailwind · responsive and mobile-first UI
**Mobile** · React Native · Capacitor · Android release builds and store delivery
**Infrastructure** · Linux · Nginx · PM2 · Cloudflare (DNS, Workers, R2, Access, Tunnels) · AWS · CI/CD
**Practice** · system design · code review · performance profiling · incident response · technical writing

---

## How I work

- **Correctness before cleverness.** State-changing code is verifiable, idempotent and safe to retry.
  I would rather ship a boring design that cannot silently corrupt data than a clever one that can.
- **Verify, don't assume.** Claims about a system get checked against the system. A fix is not finished
  until there is evidence it works, and evidence it did not break something adjacent.
- **Fix the class, not the instance.** When a bug is found, I look for its siblings — the same mistake
  usually exists in three other places.
- **Recoverable by design.** Off-site, restore-tested backups. An untested backup is not a backup.
- **Documented decisions.** The reasoning lives next to the code, so whoever inherits it gets context
  instead of archaeology.

---

## Open source

**[express-idempotency](https://github.com/milonpatowary/express-idempotency)** — Stripe-style
idempotency keys for Express, so a retried request cannot charge a customer twice. Handles the case
most implementations miss: two copies of a request arriving at the same moment rather than one after
the other. Redis, MongoDB and in-memory stores; zero runtime dependencies.

**[mongodb-aggregation-cookbook](https://github.com/milonpatowary/mongodb-aggregation-cookbook)** —
Sixteen aggregation pipelines you can actually run, each with the index that makes it fast and the
version you probably wrote first. Every recipe is covered by a test that recomputes the answer
independently, so a broken pipeline fails CI instead of quietly reporting a wrong number.

---

## Engagement

Available for **retained development**, **technical consulting**, and **platform ownership** contracts —
directly through Zexabit Technology Ltd, or via **Upwork** for smaller and fixed-scope pieces. Comfortable
owning a system end to end, or joining an existing team to strengthen a specific layer.

**Contact** — support@zexabit.com · [zexabit.com](https://zexabit.com)
