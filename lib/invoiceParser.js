import { SKU_CODES, detectPlatform } from "./skuConfig";

// ─── SKU alias table ─────────────────────────────────────────────────────────
// Each entry: [regex pattern, SKU code]
// Order matters — more specific patterns first

const SKU_PATTERNS = [
  // Chicken Chips
  [/chicken\s*chips?\s*[-–]?\s*(portuguese\s*)?peri[\s-]*peri/i, "CCP"],
  [/chicken\s*chips?\s*[-–]?\s*(english\s*)?cheddar(\s*cheese)?/i, "CCC"],
  [/chicken\s*chips?\s*[-–]?\s*(classic\s*)?salted/i, "CCS"],
  [/chicken\s*chips?\s*[-–]?\s*sea\s*salt/i, "CCS"],
  [/chicken\s*chips?\s*[-–]?\s*amritsari\s*achari/i, "CCA"],

  // Pork Puffs (both formats: "Pork Puffs - X" and "X (Pork Puffs)")
  [/pork\s*puffs?\s*[-–]?\s*(portuguese\s*)?peri[\s-]*peri/i, "PPP"],
  [/(portuguese\s*)?peri[\s-]*peri\s*\(?\s*pork\s*puffs?\s*\)?/i, "PPP"],
  [/pork\s*puffs?\s*[-–]?\s*amritsari\s*achari/i, "PPA"],
  [/amritsari\s*achari\s*\(?\s*pork\s*puffs?\s*\)?/i, "PPA"],

  // Buffalo
  [/buffalo\s*(jerky\s*)?[-–]?\s*tellicherry\s*pepper/i, "BTP"],
  [/buffalo\s*(jerky\s*)?[-–]?\s*korean\s*gochujang/i, "BKG"],
  [/buffalo\s*(jerky\s*)?[-–]?\s*smoaky\s*masala/i, "BSM"],
  [/buffalo\s*(jerky\s*)?[-–]?\s*kerala\s*fry/i, "BKF"],
  [/buffalo\s*(jerky\s*)?[-–]?\s*tokyo\s*teriyaki/i, "BTT"],

  // Chicken Jerky
  [/chicken\s*(jerky\s*)?[-–]?\s*smoaky\s*masala/i, "CSM"],
  [/chicken\s*(jerky\s*)?[-–]?\s*korean\s*gochujang/i, "CKG"],
  [/chicken\s*(jerky\s*)?[-–]?\s*murgh\s*mughlai/i, "CMM"],
  [/chicken\s*(jerky\s*)?[-–]?\s*karnataka\s*nati/i, "CKN"],
  [/chicken\s*(jerky\s*)?[-–]?\s*tokyo\s*teriyaki/i, "CTT"],
];

function matchSku(itemName) {
  const name = itemName.trim();
  for (const [pattern, code] of SKU_PATTERNS) {
    if (pattern.test(name)) return code;
  }
  return null;
}

// ─── Extract invoice number ──────────────────────────────────────────────────

function extractInvoiceNumber(text) {
  // Zoho prints the number as "#  : TJPL/26-27/0495" (older templates used
  // "Retail123" or "INV-000123"). Accept any letter-led token of letters,
  // digits, slashes and dashes that contains at least one digit. Requiring a
  // leading letter keeps the purely numeric "P.O.#  : 4517407069" from matching.
  const m = text.match(/(?:invoice\s*)?#\s*:\s*([A-Z][A-Z0-9\/-]*\d[A-Z0-9\/-]*)/i);
  if (m) return m[1];
  // Legacy fallback: "#" without a colon
  const legacy = text.match(/(?:invoice\s*)?#\s*(Retail\d+|INV[A-Z0-9-]+)/i);
  return legacy ? legacy[1] : "";
}

// ─── Extract PO number ───────────────────────────────────────────────────────

function extractPoNumber(text) {
  // Zoho prints "P.O.#  : 4517407069". Also accept "PO No", "PO Number", "PO #".
  // Require a digit in the value so an empty "P.O.#  :" followed by "BILL TO"
  // does not capture the next label as the PO number.
  const m = text.match(/P\.?\s*O\.?\s*(?:#|no\.?|number)\s*:?\s*([A-Z0-9\/-]*\d[A-Z0-9\/-]*)/i);
  return m ? m[1] : "";
}

// ─── Extract invoice date ────────────────────────────────────────────────────

function extractInvoiceDate(text) {
  // PDF text has no real newlines — match date after "Invoice Date" up to next field
  const m = text.match(/invoice\s*date\s*:\s*(\d{1,2}[\/\s]\s*(?:\d{2}|[A-Za-z]{3,9})\s*[\/\s]\s*\d{4})/i);
  if (!m) return "";
  const raw = m[1].trim().replace(/\s+/g, " ");

  // Already DD/MM/YYYY
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(raw)) return raw;

  // "25 Mar 2026" format
  const dateMatch = raw.match(/(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*\s+(\d{4})/i);
  if (dateMatch) {
    const months = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
    const dd = dateMatch[1].padStart(2, "0");
    const mm = months[dateMatch[2].toLowerCase().slice(0, 3)];
    const yyyy = dateMatch[3];
    return `${dd}/${mm}/${yyyy}`;
  }

  return raw;
}

// ─── Extract invoice total ───────────────────────────────────────────────────

function extractInvoiceTotal(text) {
  // Zoho prints "Total (Tax Inclusive)   Rs.10,046.23  Balance Due   Rs.10,046.23".
  // Prefer the tax-inclusive total, then Balance Due, then a bare "Total Rs.x".
  const amount = "(?:Rs\\.?|₹|INR)?\\s*([\\d,]+\\.\\d{2})";
  const patterns = [
    new RegExp("total\\s*\\(\\s*tax\\s*inclusive\\s*\\)\\s*" + amount, "i"),
    new RegExp("balance\\s*due\\s*" + amount, "i"),
    new RegExp("\\btotal\\s*(?:Rs\\.?|₹|INR)\\s*([\\d,]+\\.\\d{2})", "i"),
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) {
      const n = parseFloat(m[1].replace(/,/g, ""));
      if (!isNaN(n)) return n;
    }
  }
  return null;
}

// ─── Extract Bill To name and location ───────────────────────────────────────

function extractBillTo(text) {
  // PDF text format: "Bill To   Ship To  Blinkit Hydrabad  BLINK COMMERCE PRIVATE LIMITED..."
  // The vendor name sits between "Bill To (Ship To)" and the legal entity / address block.

  // Strategy: grab text after "Bill To" (optionally "Ship To"), then take the first
  // "chunk" separated by 2+ spaces — that's the vendor nickname.
  const billToMatch = text.match(/Bill\s+To\s+(?:Ship\s+To\s+)?(.{5,500}?)(?:\s{2,}(?:#|Item|HSN|\d+\s+(?:Chicken|Buffalo|Pork|Amritsari|Portuguese)))/i);

  let vendorBlock = "";
  if (billToMatch) {
    vendorBlock = billToMatch[1];
  } else {
    // Fallback: just grab after "Bill To Ship To"
    const fallback = text.match(/Bill\s+To\s+(?:Ship\s+To\s+)?(.{5,300})/i);
    if (fallback) vendorBlock = fallback[1];
  }

  // The vendor block may be: "Blinkit Hydrabad  BLINK COMMERCE PRIVATE LIMITED Survey Nos. 664..."
  // Split by 2+ spaces and take the first chunk as the vendor name
  let name = "";
  if (vendorBlock) {
    const chunks = vendorBlock.split(/\s{2,}/).map((s) => s.trim()).filter(Boolean);
    name = chunks[0] || "";
  }

  // Location detection from the address block after Bill To
  const cities = [
    "Mumbai", "Bengaluru", "Bangalore", "Pune", "Delhi", "New Delhi",
    "Kolkata", "Goa", "Jhajjar", "Hyderabad", "Hydrabad", "Chennai",
    "Jaipur", "Ahmedabad", "Lucknow", "Chandigarh", "Gurugram", "Gurgaon",
    "Noida", "Thane", "Navi Mumbai", "Faridabad", "Rajpura", "Kundli",
    "Medchal", "Kalyaninagar", "Kalyani Nagar",
  ];

  const billToIndex = text.search(/bill\s*to/i);
  const addressBlock = text.slice(billToIndex, billToIndex + 600);
  let location = "";

  // First check the vendor name itself for city clues
  const vendorLower = name.toLowerCase();
  for (const city of cities) {
    if (vendorLower.includes(city.toLowerCase())) {
      location = city;
      break;
    }
  }

  // If not found in name, search the address block
  if (!location) {
    for (const city of cities) {
      if (new RegExp("\\b" + city + "\\b", "i").test(addressBlock)) {
        location = city;
        break;
      }
    }
  }

  // Normalize city names
  const cityNormalize = {
    hydrabad: "Hyderabad",
    bangalore: "Bengaluru",
    gurgaon: "Gurugram",
    "new delhi": "Delhi",
    medchal: "Hyderabad",
    kundli: "Kundli",
    rajpura: "Rajpura",
    "kalyani nagar": "Pune",
    kalyaninagar: "Pune",
  };
  if (location && cityNormalize[location.toLowerCase()]) {
    location = cityNormalize[location.toLowerCase()];
  }

  return { name, location };
}

// ─── Extract line items with quantities ──────────────────────────────────────

function extractLineItems(text) {
  const items = [];
  const seen = new Set(); // track positions to avoid double-matching

  // Primary strategy: for each SKU pattern, find ALL occurrences in the text.
  // Then for each match, look for the pattern: {HSN 6-8 digits} {qty}.xx pack
  // right after the product name.
  //
  // PDF text format example:
  // "1   Chicken chips Classic salted   02109900   100.00 pack 65.00   5%   309.52   6,500.00"
  // "2   Chicken Chips Portuguese Peri Peri   02109900   50.00 pack 65.00   ..."
  //
  // Key: the word "pack" always follows the quantity.

  for (const [pattern, code] of SKU_PATTERNS) {
    // Use a global version of the pattern to find all matches
    const globalPattern = new RegExp(pattern.source, "gi");
    let match;
    while ((match = globalPattern.exec(text)) !== null) {
      // Avoid double-counting the same position
      const posKey = `${match.index}`;
      if (seen.has(posKey)) continue;

      // Look at the text after this match for: HSN + qty + "pack"
      const afterText = text.slice(match.index + match[0].length, match.index + match[0].length + 150);

      // Pattern: optional text, then 6-8 digit HSN, then qty (with decimals) followed by "pack"
      const qtyMatch = afterText.match(/\s+\d{6,8}\s+(\d+(?:\.\d+)?)\s*pack/i);
      if (qtyMatch) {
        const qty = Math.round(parseFloat(qtyMatch[1]));
        if (qty > 0) {
          items.push({ sku: code, quantity: qty });
          seen.add(posKey);
        }
      } else {
        // Fallback: look for qty.xx pack without HSN (maybe HSN was merged)
        const fallbackQty = afterText.match(/(\d+(?:\.\d+)?)\s*pack/i);
        if (fallbackQty) {
          const qty = Math.round(parseFloat(fallbackQty[1]));
          if (qty > 0) {
            items.push({ sku: code, quantity: qty });
            seen.add(posKey);
          }
        }
      }
    }
  }

  return items;
}

// ─── Split multi-invoice PDF text ────────────────────────────────────────────

function splitInvoices(text) {
  const parts = text.split(/(?=TAX\s*INVOICE)/i);
  return parts.filter((p) => /TAX\s*INVOICE/i.test(p));
}

// ─── Main parse function ─────────────────────────────────────────────────────

export function parseInvoiceText(text) {
  const invoiceTexts = splitInvoices(text);
  const blocks = invoiceTexts.length > 0 ? invoiceTexts : [text];

  const invoices = [];

  for (const block of blocks) {
    const invoiceNumber = extractInvoiceNumber(block);
    const poNumber = extractPoNumber(block);
    const invoiceDate = extractInvoiceDate(block);
    const { name, location } = extractBillTo(block);
    const platform = detectPlatform(name);
    const lineItems = extractLineItems(block);
    const invoiceTotal = extractInvoiceTotal(block);

    if (invoiceNumber || lineItems.length > 0) {
      invoices.push({
        invoice_number: invoiceNumber,
        po_number: poNumber,
        invoice_date: invoiceDate,
        bill_to_name: name,
        location,
        platform,
        invoice_total: invoiceTotal,
        line_items: lineItems,
      });
    }
  }

  return invoices;
}
