'use strict';
const { COUNTRIES_FA } = require('../renderer/i18n.js');
const { normalizeFa } = require('./persian.js');

// One name per country, so a country the owner typed by hand (Persian "ایران", "iran", "UK") is found by the same filter as the OMDb spelling.
const SAME = { 'united states': 'USA', 'united states of america': 'USA', us: 'USA', uk: 'United Kingdom', 'great britain': 'United Kingdom', czechia: 'Czech Republic' };
const byName = new Map();
for (const [en, fa] of Object.entries(COUNTRIES_FA)) {
  const name = SAME[en.toLowerCase()] ?? en;
  byName.set(en.toLowerCase(), name);
  if (!byName.has(normalizeFa(fa))) byName.set(normalizeFa(fa), name);
}
for (const [alias, name] of Object.entries(SAME)) byName.set(alias, name);

const canonicalCountry = (name) => byName.get(normalizeFa(String(name).trim())) ?? String(name).trim();

// "Iran, USA", "ایران، ترکیه", "Iran / France" -> ['Iran', 'USA'], each once
function splitCountries(text) {
  if (!text) return [];
  const seen = new Set();
  const out = [];
  for (const part of String(text).split(/\s*[,،;؛/]\s*/)) {
    if (!part.trim()) continue;
    const name = canonicalCountry(part);
    if (!seen.has(name.toLowerCase())) { seen.add(name.toLowerCase()); out.push(name); }
  }
  return out;
}

module.exports = { canonicalCountry, splitCountries };
