# Measurably — Monetization Strategy

**"Strava for AI Usage"** — Track, score, and improve how you use AI tools.

*Last updated: March 2026*

---

## Table of Contents

1. [Market Positioning](#market-positioning)
2. [Pricing Tiers](#pricing-tiers)
3. [Feature Gating Details](#feature-gating-details)
4. [Conversion Triggers](#conversion-triggers)
5. [Growth Flywheel](#growth-flywheel)
6. [Pricing Psychology](#pricing-psychology)
7. [Revenue Projections](#revenue-projections)
8. [Implementation Roadmap](#implementation-roadmap)

---

## Market Positioning

### Competitive Landscape

Measurably sits in the gap between **developer analytics** (LinearB at $35-46/user/mo, Waydev at $29-54/user/mo) and **personal productivity tools** (Grammarly at $12-30/mo). It is NOT a developer analytics platform — it is a personal improvement tool with team features. This distinction is critical to pricing.

**Closest analogs and their pricing:**

| Product | Model | Individual Price | Team Price |
|---------|-------|-----------------|------------|
| Grammarly | Freemium + upsell | $12/mo (annual) | $15/user/mo |
| Strava | Freemium + subscription | $6.67/mo (annual) | N/A |
| GitHub Copilot | Subscription | $10/mo | $19/user/mo |
| LinearB | Sales-led | N/A | $35/user/mo |
| Notion AI | Add-on | $10/mo | $10/user/mo |

**Measurably's wedge:** None of these tools tell you whether you're *good at using AI*. Copilot helps you code with AI; Measurably tells you if you're using Copilot well. This is complementary, not competitive — which makes it easier to justify as a line item.

---

## Pricing Tiers

### Free — $0/forever
*"See your score."*

| Feature | Included |
|---------|----------|
| Chrome Extension (all supported tools) | Yes |
| Prompt Effectiveness Score (PES) on every prompt | Yes |
| 6-dimension breakdown per prompt | Yes |
| Last 7 days of history | Yes |
| Daily score trend (7 days) | Yes |
| 1 AI tool connected | Yes |
| Basic tips after each prompt | Yes |
| Weekly email digest | No |
| Export | No |

**Why this works:** The free tier delivers the core "aha moment" — seeing your PES score on a prompt you just wrote. It is generous enough that users develop the habit of checking their score, but limited enough (7-day window, 1 tool) that power users hit the wall quickly.

---

### Pro — $9/month ($7/month billed annually at $84/year)
*"Track your growth."*

| Feature | Included |
|---------|----------|
| Everything in Free | Yes |
| Unlimited history | Yes |
| All AI tools connected (ChatGPT, Claude, Cursor, Copilot, etc.) | Yes |
| Trend charts & analytics dashboard | Yes |
| Dimension-level trends over time | Yes |
| Weekly email digest with insights | Yes |
| Prompt templates & improvement suggestions | Yes |
| Personal goals & streaks | Yes |
| Export data (CSV/JSON) | Yes |
| Badge system & achievements | Yes |
| "Before/After" prompt comparison tool | Yes |

---

### Team — $14/user/month ($12/user/month billed annually)
*"Level up your whole team."*
Minimum 5 seats.

| Feature | Included |
|---------|----------|
| Everything in Pro | Yes |
| Team dashboard with anonymized scores | Yes |
| Team-level PES trends | Yes |
| Team challenges & leaderboards (opt-in) | Yes |
| Manager insights (aggregate only, never individual prompts) | Yes |
| Onboarding playbooks per AI tool | Yes |
| Shared prompt templates library | Yes |
| Team benchmarks by role (eng, PM, design, etc.) | Yes |
| SSO (Google Workspace, Okta) | Yes |
| Priority support | Yes |
| Admin controls & seat management | Yes |

---

### Enterprise — Custom pricing (starts at $18/user/month, 50+ seats)
*"AI ROI, measured."*

| Feature | Included |
|---------|----------|
| Everything in Team | Yes |
| Org-wide analytics & reporting | Yes |
| AI adoption tracking across departments | Yes |
| Custom scoring dimensions | Yes |
| API access for integration with internal dashboards | Yes |
| SAML SSO | Yes |
| Dedicated CSM | Yes |
| Custom onboarding & training | Yes |
| Data residency options | Yes |
| SLA & uptime guarantees | Yes |
| Procurement & security review support | Yes |
| Volume discounts (negotiated) | Yes |

---

## Feature Gating Details

### What is gated and why

The gating strategy follows a principle: **score freely, track for money, collaborate for more money.**

```
FREE                     PRO                        TEAM
Score every prompt  -->  See trends over time  -->  See team trends
1 tool              -->  All tools             -->  Shared templates
7-day window        -->  Unlimited history     -->  Team challenges
Basic tips          -->  Smart suggestions     -->  Manager insights
```

**Critical rule:** Never gate the core scoring. A user should always be able to see their PES on the prompt they just wrote. Gating the score itself would kill the viral loop.

### Database-level gating (Supabase RLS)

Since the stack is Supabase, feature gating maps cleanly to RLS policies:

- `prompts` table: Free users' rows auto-expire after 7 days (background Edge Function cleanup)
- `analytics_*` tables: Pro+ only (RLS policy checks `subscription_tier`)
- `team_*` tables: Team+ only
- `templates` table: Shared templates require Team+; personal templates require Pro+

---

## Conversion Triggers

### Free to Pro (target: 8-12% conversion)

These are the moments where a free user feels the pain:

1. **The 8th day.** User opens dashboard and sees their history is gone. They had a great score on Day 3 — now it's deleted. This is the #1 conversion trigger. Surface a message: *"Your PES improved 23% last week. Upgrade to keep tracking your progress."*

2. **Second tool added.** User tries to connect Claude after using ChatGPT. Hits the 1-tool limit. They're already bought in on the concept.

3. **The plateau.** After 2-3 weeks, basic tips repeat. Pro unlocks contextual, dimension-specific improvement suggestions. Tease: *"Your Specificity score has been flat at 62. Pro members get targeted exercises to improve specific dimensions."*

4. **Social proof.** Show Pro badge on shareable score cards. When someone shares a score, viewers see "Pro Member" and a richer visualization.

5. **Weekly digest.** After the first week, send a teaser email: *"Here's what your week looked like — upgrade to Pro for the full breakdown."* Show 2 of 6 dimensions, blur the rest.

### Pro to Team (target: 15-20% of Pro users in companies)

1. **The forward.** Pro user forwards their weekly digest to their manager. Include a CTA: *"Want this for your whole team?"*

2. **The question.** When a Pro user's manager asks "how's the team doing with AI tools?", the Pro user becomes an internal champion. Give them a one-click "Request Team Plan" flow that sends a pre-written email to their manager.

3. **Team trial.** Offer Pro users a 14-day Team trial for up to 10 people. Let them invite colleagues. The trial creates social proof internally.

4. **Benchmark hunger.** Pro users see their scores but have no context. Team tier shows "You're in the 78th percentile of engineers at your company." People are deeply motivated by relative performance.

### Team to Enterprise

1. **Department expansion.** One team of 8 adopts it. Their VP sees the aggregate dashboard and asks "can we get this for all 200 engineers?" This is the land-and-expand motion.

2. **AI ROI reporting.** Enterprise tier provides the data for "we spent $X on AI tools and our team's effectiveness improved Y%." This is the slide that gets budget approved.

3. **Procurement trigger.** At 50+ seats, companies need SSO, security reviews, and invoicing. These are standard enterprise gates.

---

## Growth Flywheel

### Bottom-Up Adoption Strategy

```
Individual discovers Measurably
        |
        v
Installs Chrome Extension (30 seconds)
        |
        v
Sees first PES score (instant value)
        |
        v
Uses it for a week (habit forms)
        |
        v
Loses history on Day 8 (conversion trigger)
        |
        v
Upgrades to Pro OR tells a colleague
        |
        v
Colleague installs (viral loop)
        |
        v
3+ people at same company = Team signal
        |
        v
Internal champion pitches Team plan
        |
        v
Manager sees aggregate data, wants more
        |
        v
Enterprise conversation
```

### Viral Mechanics

**1. Shareable Score Cards**

After each prompt session, users can generate a score card image:

```
+-----------------------------------+
|  My AI Effectiveness Score        |
|  ================================ |
|  PES: 87/100         [Pro badge]  |
|                                   |
|  Specificity    ████████░░  82    |
|  Context        █████████░  91    |
|  Clarity        ████████░░  85    |
|  Iteration      ███████░░░  73    |
|  Constraints    █████████░  88    |
|  Output Format  █████████░  93    |
|                                   |
|  "Strava for AI" — measurably.ai  |
+-----------------------------------+
```

Share to: Twitter/X, LinkedIn, Slack. Each card links back to measurably.ai with a referral code.

**2. Team Challenges**

- "30-Day PES Challenge" — team commits to improving average PES by 10 points
- Weekly leaderboards (opt-in, anonymizable)
- "Streak" badges for consecutive days above a PES threshold

**3. "Prompt of the Week"**

- Anonymized, high-scoring prompts surfaced to the community
- Users can study what makes a 95+ PES prompt
- Creates content for social media and newsletters

**4. Referral Program**

- Free users: Refer 3 friends, get 1 month of Pro free
- Pro users: Refer someone who upgrades, get 1 month free
- Team admins: Refer another team, get 10% off next quarter

### Content Marketing Angles

| Channel | Content Type | Goal |
|---------|-------------|------|
| Blog | "We analyzed 100K prompts — here's what separates the top 10%" | SEO + authority |
| Twitter/X | Daily prompt scoring tips, "Rate this prompt" threads | Awareness |
| LinkedIn | "Our engineering team's PES improved 34% in 60 days" (case studies) | Enterprise leads |
| YouTube | "I scored every prompt for 30 days — here's what happened" | Viral discovery |
| Newsletter | Weekly "State of AI Prompting" with anonymized aggregate data | Retention + authority |
| Dev communities | Posts in r/ChatGPT, Hacker News, dev.to | Bottom-up adoption |

**Key content thesis:** Measurably generates unique data that nobody else has — aggregate prompting quality data across tools. This data is the content moat. Publish quarterly "State of AI Effectiveness" reports.

---

## Pricing Psychology

### Why $9/month for Pro

- **Below the "ask permission" threshold.** $9/mo is an expense most individuals can put on a personal card without budget approval. This is critical for bottom-up adoption.
- **Grammarly anchor.** Grammarly Pro is $12/mo. Measurably should be slightly cheaper because it's newer and needs to build trust. Once established, price can increase.
- **Not $5.** At $5/mo, revenue per user is too low to sustain a startup. $9 balances accessibility with unit economics. A $5 product also signals "toy."
- **Not $15.** At $15/mo, you cross the "do I really need this?" threshold for individuals. Save $15+ for team pricing where budget comes from the company.

### Why $14/user/month for Team

- **Company money, not personal money.** Once a company is paying, the bar is different. $14/user/mo is $168/user/year — roughly the cost of one team lunch per person per year. Easy to justify.
- **Below Copilot.** GitHub Copilot Business is $19/user/mo. Measurably at $14 feels complementary, not competitive. "We pay $19 for Copilot AND $14 for Measurably" is easier to approve than "$33 for another coding tool."
- **Above Notion AI.** Notion AI add-on is $10/user/mo. Measurably provides more specialized value.
- **5-seat minimum.** Prevents individuals from gaming the Team tier for features. Also ensures the team features actually work (leaderboards need participants).

### Annual vs Monthly

- **28% discount for annual** ($84/year vs $108/year at monthly rate). Industry standard is 15-30%. 28% is aggressive enough to push annual without feeling desperate.
- **Annual is the default.** Monthly is available but presented as the more expensive option. The pricing page shows annual first.
- **Why push annual:** Reduces churn (users who commit annually have 12 months to build the habit), improves cash flow, and increases LTV.

### Anchoring Strategy on the Pricing Page

```
[Free]          [Pro - Popular]        [Team]           [Enterprise]
 $0              $7/mo*                $12/user/mo*      Custom
                 billed annually       billed annually    Talk to us

 * $9/mo if billed monthly            * $14/user/mo monthly
```

The "Popular" badge goes on Pro. This is the target conversion. Team is positioned as the natural next step, not the primary CTA.

---

## Revenue Projections

### Assumptions

- Free-to-Pro conversion: 8% (conservative for developer tools with strong value prop; Grammarly achieves ~5% at massive scale, niche tools do better)
- Pro-to-Team conversion: 15% of Pro users trigger a team purchase (average team: 12 seats)
- Team-to-Enterprise: 5% of teams expand to enterprise (average: 80 seats)
- Monthly churn: 4% (Pro), 2% (Team), 1% (Enterprise)
- Annual plan adoption: 60%
- Blended Pro ARPU: $7.80/mo (weighted by annual/monthly mix)
- Blended Team ARPU: $12.60/user/mo

### Scenario: 1,000 Registered Users

| Metric | Value |
|--------|-------|
| Free users | 920 |
| Pro subscribers | 80 (8%) |
| Team users | ~12 (1 team of 12, from Pro conversion) |
| Monthly Pro revenue | $624 |
| Monthly Team revenue | $151 |
| **Total MRR** | **$775** |
| **ARR** | **$9,300** |

*At 1K users, revenue is negligible. This is the "prove the product" phase. Focus entirely on activation rate and retention.*

### Scenario: 10,000 Registered Users

| Metric | Value |
|--------|-------|
| Free users | 9,200 |
| Pro subscribers | 800 |
| Team users | ~144 (12 teams avg 12 seats) |
| Enterprise users | ~48 (1 enterprise deal, 48 seats) |
| Monthly Pro revenue | $6,240 |
| Monthly Team revenue | $1,814 |
| Monthly Enterprise revenue | $864 (at $18/seat) |
| **Total MRR** | **$8,918** |
| **ARR** | **$107,016** |

*At 10K users, you have a real signal. If conversion rate holds at 8%+, you have a business. If it's below 5%, revisit the value prop or gating strategy.*

### Scenario: 100,000 Registered Users

| Metric | Value |
|--------|-------|
| Free users | 92,000 |
| Pro subscribers | 8,000 |
| Team users | ~1,440 (120 teams avg 12 seats) |
| Enterprise users | ~480 (6 enterprise deals, avg 80 seats) |
| Monthly Pro revenue | $62,400 |
| Monthly Team revenue | $18,144 |
| Monthly Enterprise revenue | $8,640 |
| **Total MRR** | **$89,184** |
| **ARR** | **$1,070,208** |

*At 100K users, this is a $1M+ ARR business. Enterprise deals start compounding — each one adds $17K+/year. The mix shifts toward Team and Enterprise over time.*

### Scenario: 500,000 Registered Users (18-24 month target if viral)

| Metric | Value |
|--------|-------|
| Pro subscribers | 40,000 |
| Team users | ~7,200 |
| Enterprise users | ~2,400 |
| **Total MRR** | **$445,920** |
| **ARR** | **$5,351,040** |

*At 500K users with these conversion rates, Measurably is a ~$5M ARR business. At this scale, enterprise sales become the growth engine — a single 500-seat deal is worth $108K/year.*

### Sensitivity Analysis

| Conversion Rate | 1K Users ARR | 10K Users ARR | 100K Users ARR |
|----------------|-------------|--------------|----------------|
| 4% (pessimistic) | $4,650 | $53,500 | $535,000 |
| 8% (base case) | $9,300 | $107,000 | $1,070,000 |
| 12% (optimistic) | $13,950 | $160,500 | $1,605,000 |

The biggest lever is not conversion rate — it's total registered users. A 50% improvement in conversion rate adds ~$535K ARR at 100K users. But going from 100K to 200K users doubles everything. **Prioritize distribution over monetization optimization in year 1.**

---

## Implementation Roadmap

### Phase 1: Free + Pro (Months 1-3)

**Goal:** Validate that people care about their PES and will pay to keep tracking it.

- Ship free tier with Chrome Extension (ChatGPT + Claude support)
- Implement 7-day history limit for free users
- Build Pro subscription via Stripe (monthly + annual)
- Implement feature flags in Supabase (`subscription_tier` column on `profiles`)
- Add RLS policies for history access based on tier
- Build the shareable score card (PNG generation or OG image)
- Set up weekly digest Edge Function (teaser for free, full for Pro)

**Key metrics to track:**
- Extension install rate
- Day 1 / Day 7 retention
- PES check frequency
- Free-to-Pro conversion rate
- Time from install to upgrade

### Phase 2: Team Tier (Months 4-6)

**Goal:** Prove that teams will pay for aggregate insights.

- Build team creation and invite flow
- Build team dashboard (aggregate PES, trends, anonymized leaderboard)
- Add Google Workspace SSO
- Build admin panel (seat management, billing)
- Launch team trial (14 days, up to 10 seats)
- Add Cursor + Copilot support to Chrome Extension

**Key metrics to track:**
- Pro-to-Team conversion rate
- Team activation (% of invited members who install)
- Team retention (monthly)
- Seats per team (expansion signal)

### Phase 3: Enterprise + Scale (Months 7-12)

**Goal:** Land first enterprise deals, build the enterprise motion.

- Add SAML SSO
- Build org-wide analytics
- API for data export to internal dashboards
- Custom scoring dimensions
- Security documentation (SOC 2 prep if traction warrants)
- Hire first AE if pipeline supports it

### Phase 4: Monetization Optimization (Months 12+)

- A/B test pricing ($7 vs $9 vs $12 for Pro)
- Test conversion trigger timing (Day 5 vs Day 8 vs Day 14 history expiry)
- Introduce annual-only plans for Team tier
- Launch "Measurably Certified" badges for individuals (potential new revenue stream)
- Explore marketplace for prompt templates (revenue share with creators)

---

## Revenue Risks & Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| AI tools add their own scoring | High | Move fast, build brand loyalty, focus on cross-tool comparison (no single tool can score across competitors) |
| Low conversion rate (<4%) | High | Tighten the free tier (5-day history, or limit scores/day), improve upgrade UX |
| Extension distribution limits | Medium | Build direct integrations via APIs where possible, explore desktop app |
| Privacy concerns slow adoption | Medium | Double down on privacy-first messaging, open-source the scoring engine, SOC 2 |
| Team buyers want more data than privacy allows | Medium | Offer opt-in granularity — users choose what to share with their team |
| Chrome Extension policy changes | Medium | Diversify to Firefox, Safari, and API-based integrations |

---

## Key Takeaways

1. **Price Pro at $9/mo** — below the "ask permission" line, above the "toy" line.
2. **Gate history, not scoring** — the score is the hook, the trend is the product.
3. **7-day history expiry is the #1 conversion trigger** — engineer this moment carefully.
4. **Distribution > monetization in year 1** — get to 10K users before optimizing pricing.
5. **The cross-tool angle is the moat** — no single AI tool can provide this; lean into multi-tool analytics.
6. **Enterprise is where the real money is** — but it follows bottoms-up adoption, don't chase it prematurely.
7. **Content from data is the marketing moat** — publish aggregate prompting insights that nobody else can.
