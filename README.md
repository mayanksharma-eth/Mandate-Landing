# Mandate Landing Page

Landing page for **Mandate**, the non-custodial execution layer for on-chain capital.

The experience presents Mandate's intent-to-settlement workflow through an interactive, animated interface covering simulation, constraint verification, MEV-protected routing, settlement, and verifiable receipts.

## Built with

- [Next.js 15](https://nextjs.org/) and the App Router
- [React 19](https://react.dev/)
- [TypeScript](https://www.typescriptlang.org/)
- [Framer Motion](https://motion.dev/)
- [Three.js](https://threejs.org/)

## Run locally

Requirements: Node.js 20 or newer and npm.

```bash
git clone https://github.com/mayanksharma-eth/Mandate-Landing.git
cd Mandate-Landing
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

No environment variables are required.

## Commands

```bash
npm run dev        # Start the development server
npm run typecheck  # Check TypeScript types
npm run build      # Create a production build
npm run start      # Run the production build
```

## Project structure

```text
app/
├── fx.tsx          # Interactive visual effects
├── landing.html    # Landing-page markup, styles, and interactions
├── layout.tsx      # Root layout and page metadata
└── page.tsx        # Next.js page composition
public/
└── logo.png        # Mandate brand asset
```

## Deploy

The project can be deployed directly to [Vercel](https://vercel.com/new) or any platform that supports Next.js:

```bash
npm run build
npm run start
```

## License

All rights reserved.
