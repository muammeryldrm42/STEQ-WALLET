// How hard a password is to guess, for the meter where one is chosen.
//
// The password is all that protects the recovery words on the disk. Whoever has that file can try passwords as fast as
// their hardware allows: about 7,000 a second on one rented GPU with the Argon2id settings of crypto-box.mjs. They start
// with known words, names, years and 123, so those count for little here, and "Password123!" is weak although it has
// everything a rule could ask for. Characters without a pattern and several separate words count in full.
//
// The estimate is in bits and leans to the low side. The meter only tells: no password is refused for being weak.

/** What people build passwords from, in English and Turkish: a guessing tool knows far more than these. */
const KNOWN = new Set(
  (
    'password passwd passwort pass parola sifre sifrem admin administrator root welcome login user guest test testing master secret default changeme ' +
    'letmein hello love iloveyou sunshine princess monkey dragon shadow football baseball basketball superman batman spiderman pokemon starwars ' +
    'michael jordan jessica ashley daniel charlie thomas robert andrew matthew joshua jennifer nicole michelle william alexander ' +
    'freedom whatever trustno summer winter spring autumn computer internet samsung apple google facebook instagram twitter telegram youtube ' +
    'chrome windows microsoft android iphone money dollar diamond golden lucky killer hunter ranger flower cookie chocolate chelsea liverpool arsenal ' +
    'barcelona madrid juventus mustang ferrari porsche mercedes correct horse battery staple ' +
    'bitcoin ethereum crypto wallet stellar lumen lumens steq solana binance coinbase metamask freighter varial quantum blockchain satoshi token vault ledger ' +
    'galatasaray fenerbahce besiktas trabzonspor cimbom istanbul ankara izmir antalya bursa adana trabzon turkiye turkey ataturk kartal aslan ' +
    'askim canim sevgilim hayatim seviyorum annem babam allah bismillah bozkurt vatan bayrak ' +
    'mehmet mustafa ahmet huseyin hasan ibrahim ismail osman yusuf murat ramazan halil suleyman abdullah mahmut fatih emre hakan serkan kemal ' +
    'burak furkan gokhan volkan muhammet muhammed fatma ayse emine hatice zeynep elif meryem merve busra kubra esra ozlem'
  ).split(' '),
);
/** Runs of neighbours: the alphabet, the digits and the rows of the keyboard, in both directions. */
const RUNS = ['abcdefghijklmnopqrstuvwxyz', '01234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1qaz2wsx3edc4rfv5tgb6yhn7ujm8ik9ol0p', 'qazwsxedcrfvtgbyhnujmikolp'].flatMap((r) => [
  r,
  [...r].reverse().join(''),
]);
/** The usual disguises, p@ssw0rd for password. */
const SWAPS = { '@': 'a', 4: 'a', 3: 'e', 1: 'i', '!': 'i', 0: 'o', $: 's', 5: 's', 7: 't' };

const isRun = (s) => RUNS.some((r) => r.includes(s)) || /^(.)\1+$/.test(s);
/** Letters, digits and signs in runs of at least this many on average: put together, not random. */
const ORDER = 2.5;

const KNOWN_BITS = 9;
const RUN_BITS = 5;
const YEAR_BITS = 7;
const DATE_BITS = 15;
const DIGIT_BITS = Math.log2(10);

const upTo = (most, two) => Number(two) >= 1 && Number(two) <= most;
/** ddmmyy, ddmmyyyy, the same with the month first, or yyyymmdd. */
const isDate = (d) => /^(\d{6}|\d{8})$/.test(d) && [[0, 2], [2, 0], [6, 4]].some(([day, month]) => upTo(31, d.slice(day, day + 2)) && upTo(12, d.slice(month, month + 2)));

/** Letters that read like a word are found in word lists: enough vowels, and no long string of consonants. */
function readsLikeAWord(w) {
  const vowels = w.replace(/[^aeiouy]/g, '').length / w.length;
  const consonants = Math.max(...w.split(/[aeiouy]+/).map((run) => run.length));
  return w.length >= 3 && !/[aeiouy]{5}/.test(w) && (consonants <= 3 ? vowels >= 1 / 6 : consonants === 4 && vowels >= 1 / 4);
}
/** A word costs about 13 bits (one of 8,000); letters beyond a word's length are taken for the next word, run together. */
const wordBits = (length) => Math.min(2.5 * length, 13) + 2.5 * Math.max(0, length - 9);

/** The guesses a good tool needs, as a power of two: the cheapest way to put the password together from what it knows. */
function passwordBits(password) {
  const text = password.slice(0, 64).normalize('NFKD').replace(/\p{M}/gu, '').replaceAll('ı', 'i');
  const low = text.toLowerCase();
  const bare = [...low].map((c) => SWAPS[c] ?? c).join('');
  // what one more character is worth when it follows no pattern: small and capital letters, digits, signs, anything else
  const kinds = [[/[a-z]/, 26], [/[A-Z]/, 26], [/\d/, 10], [/[ -/:-@[-`{-~]/, 33], [/[^ -~]/, 33]];
  const each = Math.log2(kinds.reduce((sum, [is, size]) => sum + (is.test(text) ? size : 0), 1));

  // Letters between separators are words ("four random words here"), and so are letters that read like one. Three or four
  // of them only where the rest has some order too: short pieces like that turn up in random characters as well.
  const pieces = text.match(/[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+/g) ?? [];
  const phrase = (low.match(/[a-z][ _.,-]+(?=[a-z])/g) ?? []).length >= 2;
  const shortest = pieces.join('').length >= pieces.length * ORDER ? 3 : 5;
  const words = new Map();
  for (const m of text.matchAll(/[A-Z]?[a-z]+|[A-Z]+(?![a-z])/g)) {
    if (phrase || (m[0].length >= shortest && readsLikeAWord(m[0].toLowerCase()))) words.set(m.index, m[0]);
  }

  const best = [0, ...Array(text.length).fill(Infinity)];
  for (let i = 0; i < text.length; i++) {
    const reach = (j, bits) => (best[j] = Math.min(best[j], best[i] + bits));
    if (/[A-Za-z\d]/.test(low[i])) reach(i + 1, each);
    // a sign that was there before, or stands between words, says nothing new; one at either end is the usual extra
    else reach(i + 1, low.slice(0, i).includes(low[i]) || (phrase && /[ _.,-]/.test(low[i])) ? 1 : i === 0 || i === text.length - 1 ? 4 : each);
    if (words.has(i)) reach(i + words.get(i).length, wordBits(words.get(i).length) + (/^[a-z]/.test(words.get(i)) ? 0 : 1));
    for (let j = i + 2; j <= text.length; j++) {
      const part = low.slice(i, j);
      if (/^\d+$/.test(part)) reach(j, /^(19|20)\d\d$/.test(part) ? YEAR_BITS : isDate(part) ? DATE_BITS : DIGIT_BITS * (j - i));
      if (j - i < 3) continue;
      if (KNOWN.has(part) || KNOWN.has(bare.slice(i, j))) reach(j, KNOWN_BITS + (text.slice(i, j) === bare.slice(i, j) ? 0 : 1));
      if (isRun(part)) reach(j, RUN_BITS);
      if (j - i >= 6 && [0, 1].every((k) => isRun(part.replace(/(.)(.?)/gs, k ? '$2' : '$1')))) reach(j, 2 * RUN_BITS); // q1w2e3
      if (low.slice(0, i).includes(part)) reach(j, 2);
    }
  }
  return best[text.length];
}

/** 1 weak, 2 fair, 3 good, 4 strong: up to about 1,000 dollars of rented GPU time, up to a million, up to a billion, more. */
export function passwordStrength(password) {
  const bits = passwordBits(password);
  return bits < 35 ? 1 : bits < 45 ? 2 : bits < 55 ? 3 : 4;
}
