# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Teachers define practical tasks and review evidence before publishing feedback.
Students submit fixed project versions, read published feedback and revise.
Both roles can read their own project source with a personal model account.

## Product Purpose

Zhiyin CodeLab connects requirements, execution evidence and teacher decisions.
AI feedback is a candidate, never an automatically published judgment.

## Capabilities and Constraints

Vue 3 and Vite; production entry is src/main-codelab.ts. Preserve all API,
authentication, permission, business state and test contracts. The visual design
system is governed exclusively by apps/web/DESIGN.md (Prismatic Calibration Lab v3.1.0),
with local appearance preferences and GSAP-assisted spatial transitions.
No external web font or invented operational metric is allowed.

## Evidence on Hand

README.md in the repository root describes eight independent checking cases,
five core requirements and six restricted Agent tools. These are product
capabilities, not proof of real-model quality or classroom acceptance.

## Accessibility & Inclusion

- Touch & mobile viewports (`<= 760px` or `pointer: coarse`): interactive targets
  at least 44 by 44 pixels; text inputs and selects at least 16px to prevent iOS auto-zoom.
- Desktop high-density workbenches (e.g. three-pane grading studio): compact 30–38px
  controls are permitted with crisp 2px keyboard focus outlines (`outline-offset: 2px`).
- Zero horizontal overflow from 320px through 1920px; reduced motion uses exactly
  zero-second (`0s`) transitions enforced centrally by `glass/motion.css`.
- Preserve native forms, disclosures (`<details>` with visible chevron indicators),
  selects, code readability (`font-variant-ligatures: none`), and source-reader focus.
- Text contrast at least 4.5:1 across light/dark themes, tinted badges, and syntax tokens;
  functional boundaries at least 3:1.
