import { fmtNumber, parseNumber } from './utils.js';

export const FORM_ORDER = ['perg-frei', 'naarn-frei', 'kostenpflichtig'];

export const FORMS = {
  'perg-frei': {
    id: 'perg-frei',
    kind: 'free',
    accent: 'perg',
    crest: './assets/wappen/perg.svg',
    crestAlt: 'Wappen der Stadtgemeinde Perg',
    eyebrow: 'Kostenlose Anlieferung',
    title: 'Stadtgemeinde Perg',
    shortTitle: 'Perg',
    subtitle: 'Feines Material · bis 5 m³',
    description: 'Grünschnitt, Rasenschnitt, Blumenschnitt, Laub, Blumenerde und feiner Heckenschnitt bis 2 cm Ø.',
    limit: 5,
    items: [
      { id: 'maurettrog-01m3', name: 'Maurettrog', detail: 'ca. 0,1 m³', volume: 0.1, icon: 'trog' },
      { id: 'gartensack-025m3', name: 'Gartensack', detail: 'ca. 0,25 m³', volume: 0.25, icon: 'sack' },
      { id: 'anhaenger-klein-1m3', name: 'Anhänger klein', detail: 'ca. 1 m³', volume: 1, icon: 'trailer-klein' },
      { id: 'anhaenger-gross-2m3', name: 'Anhänger groß', detail: 'ca. 2 m³', volume: 2, icon: 'trailer-gross' }
    ]
  },
  'naarn-frei': {
    id: 'naarn-frei',
    kind: 'free',
    accent: 'naarn',
    crest: './assets/wappen/naarn.webp',
    crestAlt: 'Wappen der Marktgemeinde Naarn',
    eyebrow: 'Kostenlose Anlieferung',
    title: 'Marktgemeinde Naarn',
    shortTitle: 'Naarn',
    subtitle: 'Feines Material · bis 5 m³',
    description: 'Grünschnitt, Rasenschnitt, Blumenschnitt, Laub, Blumenerde und feiner Heckenschnitt bis 2 cm Ø.',
    limit: 5,
    items: [
      { id: 'kuebel-20l', name: 'Kübel', detail: 'ca. 20 Liter · 0,02 m³', volume: 0.02, icon: 'kuebel' },
      { id: 'maurettrog-01m3', name: 'Maurettrog', detail: 'ca. 0,1 m³', volume: 0.1, icon: 'trog' },
      { id: 'gartensack-025m3', name: 'Gartensack', detail: 'ca. 0,25 m³', volume: 0.25, icon: 'sack' },
      { id: 'anhaenger-klein-1m3', name: 'Anhänger klein', detail: 'ca. 1 m³', volume: 1, icon: 'trailer-klein' },
      { id: 'anhaenger-gross-2m3', name: 'Anhänger groß', detail: 'ca. 2 m³', volume: 2, icon: 'trailer-gross' }
    ]
  },
  kostenpflichtig: {
    id: 'kostenpflichtig',
    kind: 'paid',
    accent: 'paid',
    crest: null,
    eyebrow: 'Kostenpflichtige Anlieferung',
    title: 'Über 5 m³',
    shortTitle: 'Kostenpflichtig',
    subtitle: 'Feines & grobes Material, Wurzelstöcke',
    description: 'Für größere Anlieferungen. Die Abrechnung erfolgt nach der Anlieferung.',
    fields: [
      {
        key: 'fineM3',
        itemId: 'feines-material',
        name: 'Feines Material',
        detail: 'Box 1 · Grün-, Rasen- und Blumenschnitt, Laub, Fallobst, feiner Heckenschnitt bis 2 cm Ø',
        unit: 'm3',
        placeholder: '0',
        icon: 'fine'
      },
      {
        key: 'coarseM3',
        itemId: 'grobes-material',
        name: 'Grobes Material',
        detail: 'Box 2 · Äste von Sträuchern und Bäumen, Stammholz',
        unit: 'm3',
        placeholder: '0',
        icon: 'coarse'
      },
      {
        key: 'rootsStk',
        itemId: 'wurzelstoeke',
        name: 'Wurzelstöcke',
        detail: 'Menge in Stück',
        unit: 'stk',
        placeholder: '0',
        icon: 'roots'
      }
    ]
  }
};

export function getForm(formId) {
  return FORMS[formId] || null;
}

export function createEmptyDraft(formId, profileId) {
  const form = getForm(formId);
  const draft = {
    formId,
    profileId: profileId || null,
    items: {},
    fields: { constructionSite: '' },
    confirmed: false,
    updatedAt: Date.now()
  };
  if (form?.kind === 'paid') {
    for (const field of form.fields) draft.fields[field.key] = '';
  } else if (form?.kind === 'free') {
    for (const item of form.items) draft.items[item.id] = 0;
  }
  return draft;
}

export function normalizeDraft(formId, saved, fallbackProfileId) {
  const base = createEmptyDraft(formId, fallbackProfileId);
  if (!saved || saved.formId !== formId) return base;
  base.profileId = saved.profileId || fallbackProfileId || null;
  base.confirmed = Boolean(saved.confirmed);
  base.updatedAt = saved.updatedAt || Date.now();
  if (saved.items && typeof saved.items === 'object') {
    for (const [key, value] of Object.entries(saved.items)) {
      const intValue = Math.max(0, Math.min(999, Math.floor(Number(value) || 0)));
      base.items[key] = intValue;
    }
  }
  if (saved.fields && typeof saved.fields === 'object') {
    for (const [key, value] of Object.entries(saved.fields)) {
      base.fields[key] = value == null ? '' : String(value);
    }
  }
  return base;
}

export function getDraftQuantity(draft, itemId) {
  return Math.max(0, Math.floor(Number(draft.items?.[itemId]) || 0));
}

export function freeTotalVolume(form, draft) {
  if (!form || form.kind !== 'free') return 0;
  let total = 0;
  for (const item of form.items) {
    total += getDraftQuantity(draft, item.id) * item.volume;
  }
  return Math.round(total * 1000) / 1000;
}

export function isOverLimit(form, draft) {
  return form?.kind === 'free' && freeTotalVolume(form, draft) > (form.limit || 5) + 1e-9;
}

export function paidFieldValue(draft, field) {
  const number = parseNumber(draft.fields?.[field.key]);
  if (!Number.isFinite(number) || number <= 0) return 0;
  if (field.unit === 'stk') return Math.floor(number);
  return Math.round(number * 100) / 100;
}

export function hasAnyQuantity(form, draft) {
  if (!form) return false;
  if (form.kind === 'free') {
    return form.items.some((item) => getDraftQuantity(draft, item.id) > 0);
  }
  return form.fields.some((field) => paidFieldValue(draft, field) > 0);
}

export function buildSubmissionItems(form, draft) {
  if (!form) return [];
  if (form.kind === 'free') {
    return form.items
      .map((item) => ({ ...item, quantity: getDraftQuantity(draft, item.id) }))
      .filter((item) => item.quantity > 0)
      .map((item) => ({
        itemId: item.id,
        name: item.name,
        detail: item.detail,
        quantity: item.quantity,
        unit: 'stk',
        volume: item.volume
      }));
  }
  return form.fields
    .map((field) => ({
      itemId: field.itemId,
      name: field.name,
      detail: field.detail,
      quantity: paidFieldValue(draft, field),
      unit: field.unit
    }))
    .filter((item) => item.quantity > 0);
}

export function submissionTotalVolume(items) {
  return Math.round(
    items.reduce((sum, item) => sum + (Number(item.volume) || 0) * (Number(item.quantity) || 0), 0) * 1000
  ) / 1000;
}

export function formatQuantity(item) {
  if (item.unit === 'm3') return `${fmtNumber(item.quantity, { maximumFractionDigits: 2 })} m³`;
  return `${fmtNumber(item.quantity)} Stk.`;
}

export function formatItemShort(item) {
  if (item.unit === 'm3') return `${fmtNumber(item.quantity, { maximumFractionDigits: 2 })} m³ ${item.name}`;
  return `${fmtNumber(item.quantity)}× ${item.name}`;
}

export function summarizeItems(items) {
  if (!items || !items.length) return '';
  return items.map(formatItemShort).join(' · ');
}

export function formBlockReason(form, draft, profile, confirmed) {
  if (!form || !draft) return 'Formular nicht gefunden.';
  if (!profile) return 'Bitte wähle ein Profil aus.';
  if (!hasAnyQuantity(form, draft)) {
    return form.kind === 'free' ? 'Wähle mindestens eine Position aus.' : 'Trage mindestens eine Menge ein.';
  }
  if (form.kind === 'free' && isOverLimit(form, draft)) {
    return 'Mehr als 5 m³ – bitte die kostenpflichtige Anlieferung wählen.';
  }
  if (form.kind === 'paid' && !String(draft.fields?.constructionSite || '').trim()) {
    return 'Trage die Baustelle ein.';
  }
  if (!confirmed) return 'Bestätige die Mengenangabe.';
  return null;
}
