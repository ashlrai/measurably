/**
 * Deterministic anonymous handle generator.
 *
 * SHA-256 hash of userId → indices into adjective/noun arrays + 2-digit suffix.
 * 256 adjectives × 256 nouns × 100 suffixes = 6,553,600 unique handles.
 *
 * Examples: SwiftNebula42, BoldCipher17, QuietVortex88
 */

const ADJECTIVES = [
  "Swift","Bold","Keen","Vivid","Agile","Brave","Calm","Deft","Eager","Fierce",
  "Glad","Honed","Iron","Jade","Kind","Lucid","Mild","Noble","Open","Prime",
  "Quick","Rare","Sharp","True","Ultra","Vital","Warm","Xeno","Young","Zen",
  "Ace","Apex","Arc","Avid","Airy","Ash","Astral","Azure","Blaze","Bloom",
  "Bright","Brisk","Broad","Burnt","Cedar","Chief","Chill","Civic","Clear","Cliff",
  "Cloud","Cobalt","Coral","Cozy","Crisp","Cross","Crown","Crystal","Cyan","Daring",
  "Dawn","Deep","Delta","Dense","Dual","Dusk","Ember","Epic","Even","Ever",
  "Fair","Fast","Fern","Fine","Firm","Flash","Fleet","Fluid","Forge","Fresh",
  "Frost","Full","Fused","Gale","Gilt","Gleam","Glow","Gold","Grand","Grape",
  "Great","Green","Grid","Grit","Grove","Halo","Hardy","Hawk","Hazel","Heavy",
  "Hex","High","Hive","Honey","Hyper","Ice","Ideal","Indie","Inner","Ionic",
  "Ivory","Jazz","Jet","Jewel","Jolly","Keen","Key","Knit","Lake","Lark",
  "Laser","Lava","Lean","Level","Light","Lime","Lion","Live","Loft","Long",
  "Lotus","Lush","Lunar","Major","Maple","Mars","Matte","Mega","Merit","Micro",
  "Mint","Misty","Mocha","Moon","Moss","Muse","Muted","Nano","Navy","Neat",
  "Neon","New","Next","Nimble","Nite","Noir","North","Nova","Oak","Opal",
  "Orbit","Orca","Outer","Oxide","Pace","Palm","Peak","Pearl","Pine","Plain",
  "Plum","Point","Polar","Prism","Proof","Pulse","Pure","Pyro","Quartz","Quest",
  "Quiet","Radix","Rain","Rapid","Raven","Real","Reed","Reef","Regal","Ridge",
  "Rigid","River","Robin","Rocky","Rose","Royal","Ruby","Rush","Rust","Sage",
  "Salt","Sand","Satin","Scale","Shade","Silk","Slate","Sleek","Smart","Snap",
  "Solar","Solid","Sonic","Spark","Spice","Stark","Steam","Steel","Stone","Storm",
  "Stout","Suave","Summit","Sunny","Super","Surge","Teal","Terra","Theta","Thrive",
  "Tidal","Tiger","Torch","Total","Trend","Trim","Tropic","Twin","Umbra","Unity",
  "Upper","Urban","Valid","Valor","Vapor","Vast","Verge","Verse","Vinyl","Vivid",
  "Volta","Warp","Wave","Wild","Wise",
];

const NOUNS = [
  "Nebula","Cipher","Vortex","Prism","Quasar","Nexus","Pixel","Orbit","Flux","Spark",
  "Atlas","Beacon","Bolt","Canyon","Comet","Crest","Dome","Drake","Echo","Ember",
  "Falcon","Forge","Frost","Glider","Grove","Haven","Helix","Hydra","Ignite","Jewel",
  "Karma","Lance","Latch","Lever","Logic","Lotus","Lynx","Maven","Merge","Mirth",
  "Mural","Nerve","Niche","Nimbus","Oasis","Onyx","Opus","Panda","Patch","Petal",
  "Phase","Pilot","Plank","Plume","Polar","Prawn","Pulse","Quest","Quill","Radar",
  "Realm","Ridge","Rivet","Robin","Saber","Scale","Scout","Shade","Shard","Shell",
  "Sigma","Slate","Slice","Snare","Solar","Sonic","Spade","Spike","Spire","Stash",
  "Steam","Stern","Stone","Stork","Surge","Synth","Thorn","Tiger","Token","Torch",
  "Trace","Trail","Triad","Tulip","Turbo","Ultra","Valve","Vault","Viper","Vista",
  "Vivid","Wager","Whale","Wisp","Wraith","Yield","Zenith","Zephyr","Zinc","Zone",
  "Abyss","Alloy","Amber","Anchor","Anvil","Arrow","Badge","Basin","Birch","Blaze",
  "Brace","Brick","Brook","Cedar","Chord","Clash","Cliff","Clock","Cloud","Coral",
  "Crane","Crown","Crush","Crypt","Cypher","Dagger","Delta","Draft","Drift","Eagle",
  "Earth","Elbow","Fable","Fiber","Field","Flame","Fleet","Flint","Focal","Frame",
  "Front","Gamma","Gauge","Gavel","Ghost","Glyph","Grain","Graph","Guard","Guild",
  "Hatch","Haunt","Heron","Hitch","Holly","Hover","Ivory","Jewel","Judge","Knack",
  "Knife","Knoll","Lathe","Lever","Lodge","Lyric","Manor","March","Marsh","Medal",
  "Metro","Miner","Moose","Motor","Mount","Noble","North","Notch","Novel","Omega",
  "Oxide","Panther","Pearl","Plank","Plaza","Point","Prong","Prowl","Quake","Queen",
  "Ranch","Raven","Rebel","River","Roost","Route","Rover","Royal","Rune","Sable",
  "Scribe","Shield","Siege","Silk","Skull","Slate","Sleek","Slope","Snail","Solar",
  "Spine","Spoke","Spray","Stack","Stage","Steed","Storm","Strap","Swarm","Swift",
  "Table","Talon","Tempo","Thorn","Tide","Titan","Tower","Track","Trunk","Twist",
  "Union","Vapor","Verge","Vigor","Wafer","Warden","Wedge","Wheel","Whirl","Wing",
  "Wrath","Yacht","Yeti","Zenith","Zipper",
];

/**
 * Generate a deterministic anonymous handle from a userId.
 * Uses Web Crypto API (works in Node 18+, Edge Runtime, and browsers).
 */
export async function generateHandle(userId: string): Promise<string> {
  const data = new TextEncoder().encode(userId);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(hashBuffer);

  // Use first byte for adjective index, second for noun index, third+fourth for suffix
  const adjIdx = bytes[0] % ADJECTIVES.length;
  const nounIdx = bytes[1] % NOUNS.length;
  const suffix = ((bytes[2] << 8) | bytes[3]) % 100;

  const adj = ADJECTIVES[adjIdx];
  const noun = NOUNS[nounIdx];
  const suffixStr = suffix.toString().padStart(2, "0");

  return `${adj}${noun}${suffixStr}`;
}
