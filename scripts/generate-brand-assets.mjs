import sharp from "sharp";
import { mkdir, writeFile } from "node:fs/promises";

// Original vector artwork developed from the owner's floral A reference.
// Keep paths (rather than font glyphs) so the monogram is identical on every device.
const petals = [0, 72, 144, 216, 288]
  .map(
    (angle, i) =>
      `<g transform="rotate(${angle})"><path d="M0 0C-8-4-19-13-16-24C-15-31-6-32-2-27C2-35 13-30 15-24C18-13 7-5 0 0Z" fill="${i % 2 ? "#ead9df" : "#e7deec"}" fill-opacity=".78"/><path d="M-2-6C-7-13-10-19-10-25M1-7C1-16 3-22 7-27M-5-9C-10-14-13-17-14-21" fill="none" opacity=".58"/></g>`,
  )
  .join("");
const stamens = Array.from(
  { length: 12 },
  (_, i) =>
    `<g transform="rotate(${i * 30})"><path d="M0-3V-10"/><circle cy="-10" r="1" fill="#b49661" stroke="none"/></g>`,
).join("");
const artwork = `<defs>
 <linearGradient id="ink" x2=".8" y2="1"><stop stop-color="#493b50"/><stop offset="1" stop-color="#68506c"/></linearGradient>
 <g id="bloom" stroke="#806b7e" stroke-width=".85" stroke-linecap="round" stroke-linejoin="round">${petals}${stamens}<circle r="4" fill="#c6ac79"/><circle r="1.6" fill="#806b7e" stroke="none"/></g>
 <g id="leaf" stroke="#8f9a82" stroke-width="1" stroke-linecap="round"><path d="M0 0C-17-2-28-13-28-30C-10-27 3-13 0 0Z" fill="#d9dfce" fill-opacity=".65"/><path d="M0 0-24-26M-8-9-20-12M-13-15-14-23" fill="none"/></g>
</defs>
<path d="m149 58 69 164c3 7 10 11 22 12v7h-86v-7c22-1 25-6 18-23l-15-36h-56l-13 36c-6 16 0 21 22 23v7H53v-7c16-3 22-9 28-23l63-153zm-43 104h46l-23-56z" fill="url(#ink)" fill-rule="evenodd"/>
<g fill="none" stroke="#8c7c83" stroke-width="1.35" stroke-linecap="round">
 <path d="M84 247c-19-34-14-62 3-95s26-57 21-83M91 145c-19-8-28-24-27-42M88 194c20 10 31 26 39 42M178 80c12-7 23-15 31-31s10-26 8-35M189 72c15 12 28 17 42 13"/>
</g>
<use href="#leaf" transform="translate(78 208) rotate(-27) scale(.75)"/>
<use href="#leaf" transform="translate(86 153) rotate(-43) scale(.65)"/>
<use href="#leaf" transform="translate(80 167) rotate(112) scale(.62)"/>
<use href="#leaf" transform="translate(115 224) rotate(150) scale(.56)"/>
<use href="#leaf" transform="translate(199 82) rotate(117) scale(.59)"/>
<use href="#leaf" transform="translate(212 47) rotate(-7) scale(.44)"/>
<use href="#bloom" transform="translate(88 187) rotate(-18) scale(1.01)"/>
<use href="#bloom" transform="translate(98 107) rotate(16) scale(.76)"/>
<use href="#bloom" transform="translate(194 57) rotate(-14) scale(.81)"/>
<g stroke="#8b758a" stroke-width="1.1" fill="#e8dce9"><path d="M216 29c-11-8-6-19 1-23 10 8 11 17-1 23Z"/><path d="M217 8c-4 7-5 13-1 21" fill="none"/></g>
<path d="M54 218c-4-6-1-13 4-16 6 6 6 12 1 18" fill="#e7d5df" stroke="#a08b97" stroke-width="1"/>
<g fill="#bea16b"><path d="m242 107 2-5 2 5 5 2-5 2-2 5-2-5-5-2Z"/><circle cx="60" cy="71" r="1.9"/><circle cx="134" cy="259" r="1.6"/></g>`;

const svg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300">${body}</svg>`;
const mark = svg(`<g transform="translate(0 10)">${artwork}</g>`);
const icon = svg(
  `<defs><linearGradient id="paper" x2="1" y2="1"><stop stop-color="#fbf7f2"/><stop offset="1" stop-color="#e9ddd7"/></linearGradient></defs><rect width="300" height="300" rx="70" fill="url(#paper)"/><rect x="12" y="12" width="276" height="276" rx="59" fill="none" stroke="#fff" stroke-opacity=".8"/><g transform="translate(12 22) scale(.91)">${artwork}</g>`,
);
const maskable = svg(
  `<rect width="300" height="300" fill="#eee4dd"/><g transform="translate(27 32) scale(.82)">${artwork}</g>`,
);
await mkdir("public/brand", { recursive: true });
await mkdir("public/icons", { recursive: true });
await writeFile("public/brand/monogram.svg", mark);
await writeFile("public/icons/icon.svg", icon);
await Promise.all([
  sharp(Buffer.from(icon))
    .resize(192, 192)
    .png()
    .toFile("public/icons/icon-192.png"),
  sharp(Buffer.from(icon))
    .resize(512, 512)
    .png()
    .toFile("public/icons/icon-512.png"),
  sharp(Buffer.from(maskable))
    .resize(512, 512)
    .png()
    .toFile("public/icons/icon-maskable.png"),
]);
console.log("ASOOM WORLDS monogram and install icons generated.");
