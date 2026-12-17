export function icon(name, className = '') {
  return `<svg class="icon ${className}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

export function brandMark(className = '') {
  return `
    <svg class="brand-mark-svg ${className}" viewBox="0 0 40 40" aria-hidden="true">
      <path d="M28.6 8.6c-7.6-.5-13.4 2.2-15.1 7.8-.9 3 .4 6 3.1 7.5 5.6 3 11.2-1.6 12-15.3Z" fill="#F8E9C9"/>
      <path d="M12.3 29.8c2.4-6.3 6.6-10.5 12.8-13.8" fill="none" stroke="#E9B45C" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M11.8 30.6c3.8-.3 6.7-1.8 8.7-4.1" fill="none" stroke="#F8E9C9" stroke-width="2" stroke-linecap="round" opacity=".7"/>
    </svg>`;
}

const ART = {
  kuebel: `
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <ellipse cx="32" cy="57" rx="16" ry="3.2" fill="#DAD1C0"/>
      <path d="M21 29h27l-4 23.5a4 4 0 0 1-4 3.5H28a4 4 0 0 1-4-3.5z" fill="#D9774A"/>
      <path d="M21 29h27l-1 6H22z" fill="#E78D60"/>
      <path d="M27 40h13M27 45h15" stroke="#B65F37" stroke-width="2" stroke-linecap="round" opacity=".5"/>
      <ellipse cx="35" cy="28" rx="14" ry="4.2" fill="#7A5438"/>
      <path d="M29 26c-1-7-7-10-11-10 0 6 4 10 9 11" fill="#4E9A60"/>
      <path d="M34 26c1-8 7-12 12-13 1 7-3 12-9 14" fill="#72B77E"/>
      <path d="M32 25c-1-7 2-12 6-16 3 5 2 12-3 17" fill="#3C8452"/>
      <path d="M25 23c1-6 3-9 7-11" stroke="#2F7546" stroke-width="1.6" stroke-linecap="round" fill="none"/>
      <circle cx="27" cy="17.5" r="2.2" fill="#F2BC4E"/>
      <circle cx="43" cy="16" r="2" fill="#F2BC4E"/>
    </svg>`,
  trog: `
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <ellipse cx="32" cy="57" rx="22" ry="3.2" fill="#DAD1C0"/>
      <path d="M11 30h42l-3.5 21a5 5 0 0 1-5 4.2H19.5a5 5 0 0 1-5-4.2z" fill="#3F4B47"/>
      <path d="M11 30h42l-1 7H12z" fill="#55635E"/>
      <path d="M17 42.5h30" stroke="#303A36" stroke-width="2" opacity=".55" stroke-linecap="round"/>
      <ellipse cx="32" cy="29.5" rx="19" ry="4.6" fill="#7A5438"/>
      <path d="M20 28c-1-5 3-8 7-8 2-4 8-5 11-2 4-1 7 2 7 5 0 3-2 5-5 5z" fill="#5FA36E"/>
      <path d="M26 27c0-4 2-7 5-9M34 27c1-4 4-7 7-8M40 28c0-3 2-6 5-7" stroke="#3C8452" stroke-width="2" stroke-linecap="round" fill="none"/>
      <circle cx="24" cy="24" r="2" fill="#F2BC4E"/>
      <circle cx="37" cy="22" r="1.8" fill="#F2BC4E"/>
    </svg>`,
  sack: `
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <ellipse cx="32" cy="57" rx="18" ry="3.2" fill="#DAD1C0"/>
      <path d="M19 29c0-2 2-4 4-4h18c2 0 4 2 4 4l-2.2 23.5a5 5 0 0 1-5 4.5H26.2a5 5 0 0 1-5-4.5z" fill="#3E6EA7"/>
      <path d="M19 30h26l-.8 7H19.8z" fill="#598BC5"/>
      <path d="M26 43h13M26 48h14" stroke="#2F5A8F" stroke-width="2" stroke-linecap="round" opacity=".55"/>
      <ellipse cx="32" cy="28.5" rx="13" ry="4.4" fill="#704E35"/>
      <path d="M23 28c-1-5 3-8 7-8 2-3 8-4 11 0 3 0 5 3 4 6-1 2-3 3-5 3z" fill="#67AA74"/>
      <path d="M28 26c0-4 2-6 5-8M36 27c1-4 3-6 6-7" stroke="#3C8452" stroke-width="2" stroke-linecap="round" fill="none"/>
      <path d="M18.5 30c-3-2-3-6 0-8M45.5 30c3-2 3-6 0-8" stroke="#2F5A8F" stroke-width="2.4" stroke-linecap="round" fill="none"/>
    </svg>`,
  'trailer-klein': trailerArt(false),
  'trailer-gross': trailerArt(true),
  fine: `
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <ellipse cx="32" cy="56" rx="20" ry="3.2" fill="#CDE3D2"/>
      <path d="M31 52c.5-11 1.5-21 4-31" stroke="#357A4B" stroke-width="3.4" stroke-linecap="round" fill="none"/>
      <path d="M34 30c-1-10 5-17 15-18 1 10-6 17-15 18Z" fill="#58A56E"/>
      <path d="M31 40c-1-9-6-15-15-16-1 9 6 15 15 16Z" fill="#77BC86"/>
      <path d="M32 47c1-7 6-11 14-12 0 7-6 11-14 12Z" fill="#3D8855"/>
      <path d="M34 30c4-5 8-9 12-12" stroke="#2F7546" stroke-width="1.8" stroke-linecap="round" fill="none"/>
      <path d="M31 40c-4-5-8-9-12-11" stroke="#2F7546" stroke-width="1.8" stroke-linecap="round" fill="none"/>
      <circle cx="15" cy="50" r="2.4" fill="#F1BD54"/>
      <circle cx="49" cy="48" r="2" fill="#F1BD54"/>
    </svg>`,
  coarse: `
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <ellipse cx="32" cy="56" rx="21" ry="3.2" fill="#E9DCC9"/>
      <path d="M11 46 43 25" stroke="#855A38" stroke-width="10" stroke-linecap="round" fill="none"/>
      <path d="M22 50 51 29" stroke="#A77349" stroke-width="9" stroke-linecap="round" fill="none"/>
      <circle cx="43" cy="25" r="5" fill="#D8B888"/>
      <circle cx="43" cy="25" r="2.2" fill="none" stroke="#A77349" stroke-width="1.5"/>
      <circle cx="51" cy="29" r="4.4" fill="#E3C79B"/>
      <circle cx="51" cy="29" r="1.8" fill="none" stroke="#A77349" stroke-width="1.4"/>
      <path d="M20 21c3-5 9-8 14-7-1 7-6 11-13 11" fill="#5FA36E"/>
      <path d="M20 21c4-2 8-4 12-7" stroke="#2F7546" stroke-width="1.8" stroke-linecap="round" fill="none"/>
      <path d="M23 46c5-5 11-8 17-9" stroke="#6E482C" stroke-width="2" stroke-linecap="round" opacity=".45" fill="none"/>
    </svg>`,
  roots: `
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <ellipse cx="32" cy="55" rx="23" ry="3.4" fill="#E6D9C6"/>
      <path d="M12 51c4-3 8-3 12-2M40 48c4-1 8-1 12 2M21 53c2-2 5-3 8-3M38 50c3 1 6 2 8 4" stroke="#7A5235" stroke-width="4.5" stroke-linecap="round" fill="none"/>
      <path d="M21 36c0-7 5-13 11-13s11 6 11 13l-3 11H24z" fill="#9A6943"/>
      <path d="M24 35c2-4 5-6 8-6s6 2 8 6" fill="none" stroke="#C89B6E" stroke-width="2" stroke-linecap="round"/>
      <ellipse cx="32" cy="35" rx="11" ry="4.6" fill="#D8B286"/>
      <ellipse cx="32" cy="35" rx="6.5" ry="2.5" fill="none" stroke="#A9784D" stroke-width="1.6"/>
      <ellipse cx="32" cy="35" rx="2.2" ry=".9" fill="#A9784D"/>
      <path d="M38 27c3-5 8-7 13-6-1 6-5 10-11 10" fill="#5FA36E"/>
      <path d="M39 28c3-2 6-4 9-5" stroke="#2F7546" stroke-width="1.7" stroke-linecap="round" fill="none"/>
    </svg>`
};

function trailerArt(gross) {
  const secondWheel = gross
    ? `<circle cx="39" cy="46.5" r="7" fill="#333B38"/><circle cx="39" cy="46.5" r="3.1" fill="#E4DCCB"/><circle cx="39" cy="46.5" r="1.2" fill="#333B38"/>`
    : '';
  const load = gross
    ? `<path d="M10 33c6-5 13-7 22-6 9 .8 16 3.5 21 7l-2 4H11z" fill="#5FA36E"/>
       <path d="M15 28c2-7 8-11 12-9-1 6-4 10-9 13z" fill="#3D8753"/>
       <path d="M31 27c1-8 7-12 14-11-1 7-5 12-11 14z" fill="#78BC83"/>
       <path d="M45 30c1-4 4-7 8-7-1 4-3 7-6 9z" fill="#4A955F"/>`
    : `<path d="M11 33c5-4 12-6 21-5 8 .7 14 3 18 6l-2 4H12z" fill="#5FA36E"/>
       <path d="M15 29c2-6 7-9 10-8 0 5-2 8-6 11z" fill="#3D8753"/>
       <path d="M30 28c1-7 6-10 11-10 0 6-3 10-8 12z" fill="#78BC83"/>
       <path d="M43 31c1-4 4-7 8-7-1 4-3 6-6 8z" fill="#4A955F"/>`;
  return `
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <ellipse cx="31" cy="57" rx="25" ry="3.2" fill="#DAD1C0"/>
      <path d="M48 39h8l3.5 5.5" stroke="#6F7E82" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
      ${load}
      <path d="M8 34h43l3 9.5H11z" fill="#B4C5CC"/>
      <path d="M12 43.5h42" stroke="#8FA4AD" stroke-width="2.5" stroke-linecap="round"/>
      <path d="M17 37h28" stroke="#E0E9EC" stroke-width="2" stroke-linecap="round"/>
      <circle cx="23" cy="47" r="7.5" fill="#333B38"/><circle cx="23" cy="47" r="3.4" fill="#E4DCCB"/><circle cx="23" cy="47" r="1.3" fill="#333B38"/>
      ${secondWheel}
    </svg>`;
}

export function itemArt(key) {
  return ART[key] || ART.fine;
}
