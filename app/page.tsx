import fs from "node:fs";
import path from "node:path";
import Script from "next/script";
import type { ReactNode } from "react";
import Fx from "./fx";
import TradePanel from "./trade";
import AccessForm from "./access";

const sourcePath = path.join(process.cwd(), "app", "landing.html");

/* React islands are spliced into the legacy markup at top-level
   <!--MANDATE_SLOT:name--> comments, so each HTML fragment stays a balanced
   document fragment. */
const SLOTS: Record<string, ReactNode> = {
  trade: <TradePanel />,
  access: <AccessForm />,
};

function getLegacyPage() {
  const source = fs.readFileSync(sourcePath, "utf8");
  const css = source.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
  const script = source.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? "";
  let html = source.match(/<body>([\s\S]*?)<script>/)?.[1] ?? "";

  html = html.replace(
    '<span class="nav-brand"><span class="sq"></span><b>Mandate</b></span>',
    '<a class="nav-brand" href="#hero" aria-label="Mandate home"><span class="logo-mark"><img src="/logo.png?v=2" alt="" /></span><b>Mandate</b></a>',
  );

  return { css, html, script };
}

export default function Home() {
  const page = getLegacyPage();
  const logoCss = `
    .nav-brand .logo-mark{width:74px;height:36px;display:block;overflow:hidden;position:relative;flex:none}
    .nav-brand .logo-mark img{position:absolute;width:112px;height:auto;max-width:none;left:50%;top:50%;transform:translate(-50%,-50%);display:block}
  `;

  // odd indices are slot names, even indices are HTML fragments
  const parts = page.html.split(/<!--MANDATE_SLOT:(\w+)-->/);

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: page.css + logoCss }} />
      <main>
        {parts.map((part, i) =>
          i % 2 === 1 ? (
            <div key={i}>{SLOTS[part] ?? null}</div>
          ) : (
            <div key={i} dangerouslySetInnerHTML={{ __html: part }} />
          ),
        )}
      </main>
      <Fx />
      <Script id="mandate-interactions" strategy="afterInteractive">
        {page.script}
      </Script>
    </>
  );
}
