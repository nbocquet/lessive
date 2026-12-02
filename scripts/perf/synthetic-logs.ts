/** Générateur synthétique déterministe, commun aux mesures et à leur passe de comptage. */
/** PRNG mulberry32 : graine fixe, suite reproductible. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const FIRST = [
  "camille",
  "julien",
  "sophie",
  "lucas",
  "emma",
  "hugo",
  "chloe",
  "louis",
  "marie",
  "paul",
  "alice",
  "victor",
  "lea",
  "antoine",
  "claire",
  "thomas",
  "laura",
  "nicolas",
  "julie",
  "adrien",
  "sarah",
  "maxime",
  "anna",
  "pierre",
  "ines",
  "olivier",
  "manon",
  "david",
  "elise",
  "simon",
  "lucie",
  "robin",
];
const SYL1 = [
  "bar",
  "quis",
  "mar",
  "vel",
  "dro",
  "zan",
  "fer",
  "lou",
  "pri",
  "gal",
  "tom",
  "bru",
  "sel",
  "nor",
  "cav",
  "jul",
];
const SYL2 = [
  "be",
  "tre",
  "vi",
  "mo",
  "ra",
  "ni",
  "co",
  "du",
  "le",
  "sa",
  "po",
  "ga",
  "ti",
  "re",
  "no",
  "xa",
];
const SYL3 = [
  "let",
  "ron",
  "dan",
  "vais",
  "gnol",
  "quet",
  "mont",
  "zier",
  "bel",
  "nac",
  "rec",
  "tal",
  "vor",
  "lin",
  "sic",
  "dot",
];

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const hex = (n: number) => n.toString(16);

interface Person {
  first: string;
  last: string;
  /** prenom.nom ou pnom */
  login: string;
  email: string;
}

/** Personne n° i, unique : nom inventé (syllabes), prénom courant, style de login selon i. */
export function person(i: number): Person {
  const last = SYL1[i & 15]! + SYL2[(i >> 4) & 15]! + SYL3[(i >> 8) & 15]!;
  const first = FIRST[(i >> 12) % FIRST.length]!;
  const suffix = Math.floor(i / (4096 * FIRST.length));
  const login = i % 2 === 0 ? `${first}.${last}` : `${first[0]}${last}`;
  const tail = suffix ? String(suffix) : "";
  return {
    first: cap(first),
    last: cap(last),
    login: login + tail,
    email: `${login}${tail}@example.org`,
  };
}
export const ip4 = (i: number) =>
  i < 131072
    ? `198.${18 + (i >> 16)}.${(i >> 8) & 255}.${i & 255}`
    : `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;
export const ip6 = (i: number) => `2001:db8:${hex((i >> 16) & 0xffff)}::${hex(i & 0xffff)}`;

export interface Planted {
  type: string;
  value: string;
}

const PATHS = [
  "/api/v1/items",
  "/static/js/app.js",
  "/login",
  "/health",
  "/orders/42",
  "/search?q=test",
  "/static/css/site.css",
];
const MONTH_ABBR = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const pad2 = (n: number) => String(n).padStart(2, "0");

export type LogVariation = "both" | "dates" | "identities";

export class LogGen {
  private readonly r: () => number;
  private readonly ratio: number;
  private readonly distinct: number;
  private readonly trackIndices: boolean;
  private planted?: Planted[];
  private readonly variation: LogVariation;
  private time = Date.UTC(2026, 10, 1, 0, 0, 0);
  /** Indices distincts tirés, pour rapporter le nombre de valeurs distinctes réellement produites. */
  readonly usedIndices = new Set<number>();

  constructor(
    seed: number,
    ratio: number,
    distinct: number,
    trackIndices = false,
    variation: LogVariation = "both",
  ) {
    this.variation = variation;
    this.ratio = ratio;
    this.distinct = distinct;
    this.trackIndices = trackIndices;
    this.r = rng(seed);
  }

  private idx(): number {
    const i = Math.floor(this.r() * this.distinct);
    if (this.trackIndices) this.usedIndices.add(i);
    return this.variation === "dates" ? 0 : i;
  }

  private stamp(kind: 0 | 1 | 2): string {
    this.time += 1 + Math.floor(this.r() * 900);
    const d = new Date(this.variation === "identities" ? Date.UTC(2026, 10, 1) : this.time);
    const hms = `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
    const value =
      kind === 0
        ? `${pad2(d.getUTCDate())}/${MONTH_ABBR[d.getUTCMonth()]}/${d.getUTCFullYear()}:${hms} +0000`
        : kind === 1
          ? `${MONTH_ABBR[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, " ")} ${hms}`
          : `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${hms}.${String(d.getUTCMilliseconds()).padStart(3, "0")}Z`;
    this.planted?.push({ type: "DATE", value });
    return value;
  }

  /** Une ligne (sans LF). Si `planted` est fourni, il reçoit les valeurs générées. */
  next(planted?: Planted[]): string {
    this.planted = planted;
    const r = this.r;
    const pid = 1000 + Math.floor(r() * 30000);
    const n = Math.floor(r() * 90000);
    if (r() >= this.ratio) {
      switch (Math.floor(r() * 4)) {
        case 0:
          return `${this.stamp(2)} INFO scheduler tick completed in ${n % 900} ms queue=default workers=4`;
        case 1:
          return `${this.stamp(2)} DEBUG cache hit ratio=0.${pad2(n % 100)} entries=${n}`;
        case 2:
          return `${this.stamp(0)} [info] ${pid}#0: worker process ${pid + 1} exited with code 0`;
        default:
          planted?.push({ type: "IP_ADDRESS", value: "0.0.0.0" });
          return `${this.stamp(1)} host sshd[${pid}]: Server listening on 0.0.0.0 port 22.`;
      }
    }
    const who = person(this.idx());
    const note = (type: string, value: string) => planted?.push({ type, value });
    const v4 = ip4(this.idx());
    const v6 = ip6(this.idx());
    switch (Math.floor(r() * 7)) {
      case 0:
        note("LOGIN", who.login);
        note("IP", v4);
        return `${v4} - ${who.login} [${this.stamp(0)}] "GET ${PATHS[n % PATHS.length]} HTTP/1.1" 200 ${n} "-" "Mozilla/5.0 (X11; Linux x86_64)"`;
      case 1:
        note("URL", "https://app.example.org/");
        note("LOGIN", who.login);
        note("IP", v6);
        return `${v6} - ${who.login} [${this.stamp(0)}] "POST /api/v1/items HTTP/1.1" 201 ${n} "https://app.example.org/" "curl/8.4"`;
      case 2:
        note("LOGIN", who.login);
        note("IP", v4);
        return `${this.stamp(1)} host sshd[${pid}]: Accepted publickey for ${who.login} from ${v4} port ${1024 + (n % 60000)} ssh2`;
      case 3:
        note("LOGIN", who.login);
        note("IP", v6);
        return `${this.stamp(1)} host sshd[${pid}]: Failed password for invalid user ${who.login} from ${v6} port ${1024 + (n % 60000)} ssh2`;
      case 4:
        note("LOGIN", who.login);
        note("EMAIL", who.email);
        note("IP", v4);
        return `${this.stamp(2)} INFO auth user=${who.login} email=${who.email} session started ip=${v4}`;
      case 5:
        note("EMAIL", who.email);
        return `${this.stamp(2)} WARN mailer delivery to ${who.email} deferred attempt=${n % 9}`;
      default:
        note("LOGIN", who.login);
        note("IP", v6);
        return `${this.stamp(2)} INFO request id=${n} user=${who.login} client=${v6} status=200 duration=${n % 700}ms`;
    }
  }
}
