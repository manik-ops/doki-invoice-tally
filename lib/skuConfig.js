export const SKU_CODES = [
  "CTT", "CKN", "CMM", "CKG", "CSM",
  "BTT", "BKF", "BSM", "BKG", "BTP",
  "PPA", "PPP",
  "CCA", "CCS", "CCC", "CCP",
];

export const SKU_NAMES = {
  CTT: "Chicken Tokyo Teriyaki",
  CKN: "Chicken Karnataka Nati",
  CMM: "Chicken Murgh Mughlai",
  CKG: "Chicken Korean Gochujang",
  CSM: "Chicken Smoaky Masala",
  BTT: "Buffalo Tokyo Teriyaki",
  BKF: "Buffalo Kerala Fry",
  BSM: "Buffalo Smoaky Masala",
  BKG: "Buffalo Korean Gochujang",
  BTP: "Buffalo Tellicherry Pepper",
  PPA: "Pork Puffs Amritsari Achari",
  PPP: "Pork Puffs Portuguese Peri-Peri",
  CCA: "Chicken Chips Amritsari Achari",
  CCS: "Chicken Chips Classic Salted",
  CCC: "Chicken Chips English Cheddar",
  CCP: "Chicken Chips Portuguese Peri Peri",
};

export const PLATFORM_RULES = [
  { match: ["blink", "blinkit", "bcpl"], platform: "Blinkit" },
  { match: ["swiggy", "pjtj", "jupiter kart", "moksh enterprises", "cloudkart"], platform: "Swiggy" },
  { match: ["zepto"], platform: "Zepto" },
];

export function detectPlatform(billToName) {
  const lower = (billToName || "").toLowerCase();
  for (const rule of PLATFORM_RULES) {
    if (rule.match.some((m) => lower.includes(m))) {
      return rule.platform;
    }
  }
  return "Retail";
}

export const TABLE_COLUMNS = [
  "Invoice #",
  "PO #",
  "Invoice Date",
  "Platform",
  "Location",
  "Vendor",
  "Total Quantity",
  "Invoice Total",
  ...SKU_CODES,
];
