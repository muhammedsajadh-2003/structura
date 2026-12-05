/** Prints a DOM element in a clean light-themed window ("Save as PDF" from the dialog). */
export function printElement(el: HTMLElement | null, title = document.title) {
  if (!el) return;
  const w = window.open('', '_blank', 'width=960,height=1200');
  if (!w) return;
  const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]')).map((n) => n.outerHTML).join('\n');
  w.document.write(`<!doctype html><html data-theme="light"><head><title>${title}</title>${styles}
    <style>body{background:#fff;padding:24px} .no-print{display:none!important} .reveal{opacity:1!important;transform:none!important}</style></head>
    <body>${el.outerHTML}</body></html>`);
  w.document.close();
  w.onload = () => setTimeout(() => { w.focus(); w.print(); }, 300);
}
