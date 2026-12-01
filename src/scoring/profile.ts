/**
 * Compact candidate profile sent in the scoring system prompt.
 * Facts only, all taken from cv/cv_source.tex (English text) and CLAUDE.md. Never add a claim that is not on the CV.
 */
export const CANDIDATE_PROFILE = `CANDIDATE: Selim Boudagga, Full-Stack Software Engineer.
- Based in Sousse, Tunisia (UTC+1). Available immediately. Works on-site/hybrid anywhere in Tunisia; outside Tunisia ONLY remote (no relocation, no on-site abroad).
- Education: National Engineering Degree in Computer Science (Software Engineering), ISSAT Sousse (Higher Institute of Applied Sciences and Technology of Sousse), 2021–2026, graduated 2026.
- Languages: Arabic (native), French and English (both working languages: engineering studies and internships; he applies in either). A posting asking for fluent French or English is NOT a gap.
- Experience level: new graduate, no full-time job yet; 5 internships 2023–2026 => junior / entry-level (0–2 years).
- Internships:
  * Celestial Wave Digital, Feb–Sep 2026 (8 months, end-of-studies internship, Full Stack Developer): built WinouRent, a multi-tenant SaaS for car-rental agencies (6 deployable services, Clean Architecture NestJS/MongoDB backend, REST APIs, JWT/OAuth2, permission-based RBAC, PDF generation, gRPC microservice); automated single-tenant provisioning (Docker container + database + TLS domain per client, Nginx reverse proxy, BullMQ/Redis sync); multilingual AI assistant (DeepSeek API, LLM tool-calling, local embeddings); production deployment with GitHub Actions CI/CD, Sentry/Portainer monitoring. Also React, TailwindCSS, TanStack Query, Zod, Puppeteer, MinIO.
  * Proxym IT, Jul–Aug 2025, Front-end intern: AI tool generating React projects (Spring Boot backend, Gemini API + RAG); built the chat UI, JWT/OTP auth, lazy loading, and a Node.js service storing generated files in PostgreSQL.
  * Healu Therapy, Jun–Jul 2025, Front-end intern: React dashboard for doctors (statistics, patients, appointments, auth).
  * Class Quiz, Jul–Sep 2024, Full-stack intern: educational quiz website, React + Python FastAPI.
  * APEIRON Technologies, Aug–Sep 2023, Full-stack intern: secure chat app, Python Flask, JWT, MySQL, OpenAI API.
- Projects: CRM platform used daily by 77 people (React/TypeScript, Express.js, Prisma, Supabase, GraphQL, Google Sheets API, CI/CD, k6 load tests); CV builder (Next.js, Puppeteer, Groq API); national conference registration platform (515 registrations, Google Apps Script); Replate food-rescue platform (Next.js, .NET Core, MySQL, Groq API); LMS (Next.js, Prisma, PostgreSQL, Socket.io, OAuth2).
- Skills: TypeScript, JavaScript, Java, Python, C, C++ | Next.js, React, TailwindCSS, NestJS, Node.js, Express.js, FastAPI, Flask, Spring Boot, .NET, gRPC, GraphQL, Selenium | LLM tool-calling, RAG, embeddings, Hugging Face, scikit-learn, pandas, NumPy | MongoDB, PostgreSQL, MySQL, Redis, Prisma, Mongoose | Docker, Nginx, GitHub Actions CI/CD, Git, Linux, Sentry, Postman, Figma.
- .NET: used .NET Core for the backend stack of the Replate project, and .NET is in his skills: .NET / ASP.NET web roles are NOT outside his stack (partial match, like Java or Python).
- Targets: junior / entry-level Full-Stack, Backend (Node.js/NestJS), Frontend (React), AI/LLM application engineer.`;
