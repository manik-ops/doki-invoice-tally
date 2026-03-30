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
  // Matches patterns like "# : Retail1386" or "Invoice# : Retail1386" or "Invoice # Retail1386"
  const m = text.match(/(?:invoice\s*)?#\s*:?\s*(Retail\d+|INV[A-Z0-9-]+)/i);
  return m ? m[1] : "";
}

// ─── Extract invoice date ────────────────────────────────────────────────────

function extractInvoiceDate(text) {
  // "Invoice Date : 25 Mar 2026" or "Invoice Date : 27/03/2026"
  const m = text.match(/invoice\s*date\s*:?\s*([^\n]{6,20})/i);
  if (!m) return "";
  const raw = m[1].trim();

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

// ─── Extract Bill To name and location ───────────────────────────────────────

function extractBillTo(text) {
  // Look for "Bill To" followed by the entity name
  const m = text.match(/bill\s*to\s*[:\n]?\s*([^\n]+)/i);
  if (!m) return { name: "", location: "" };

  const name = m[1].trim().replace(/\s{2,}/g, " ");

  // Try to find city from the address block after Bill To
  // Common cities in DOKi invoices
  const cities = [
    "Mumbai", "Bengaluru", "Bangalore", "Pune", "Delhi", "New Delhi",
    "Kolkata", "Goa", "Jhajjar", "Hyderabad", "Hydrabad", "Chennai",
    "Jaipur", "Ahmedabad", "Lucknow", "Chandigarh", "Gurugram", "Gurgaon",
    "Noida", "Thane", "Navi Mumbai",
  ];

  // Search in a wider area after "Bill To"
  const billToIndex = text.search(/bill\s*to/i);
  const addressBlock = text.slice(billToIndex, billToIndex + 500);
  let location = "";
  for (const city of cities) {
    if (new RegExp(city, "i").test(addressBlock)) {
      location = city;
      // Normalize common misspellings
      if (location.toLowerCase() === "hydrabad") location = "Hyderabad";
      if (location.toLowerCase() === "bangalore") location = "Bengaluru";
      if (location.toLowerCase() === "gurgaon") location = "Gurugram";
      if (location.toLowerCase() === "new delhi") location = "Delhi";
      break;
    }
  }

  return { name, location };
}

// ─── Extract line items with quantities ──────────────────────────────────────

function extractLineItems(text) {
  const items = [];

  // Strategy: find lines that contain a known product name followed by numbers.
  // Zoho invoice line items typically have: # | Item & Description | HSN/SAC | Qty | ...
  // The quantity is the number right after HSN code (usually 8-digit like 16023190)

  // Split text into lines for analysis
  const lines = text.split(/\n/);

  for (const line of lines) {
    // Try to match each SKU pattern against this line
    for (const [pattern, code] of SKU_PATTERNS) {
      if (pattern.test(line)) {
        // Found a product name in this line - extract the quantity
        // HSN codes are typically 8-digit numbers like 16023190, 16023200, 19059030
        // Quantity appears after the HSN code
        // Pattern: ... HSN ... Qty ...
        // Look for numbers in the line - skip the line item # and HSN code
        const qty = extractQuantityFromLine(line);
        if (qty > 0) {
          items.push({ sku: code, quantity: qty });
        }
        break; // Don't double-match
      }
    }
  }

  // If line-by-line didn't work well, try a block-based approach
  if (items.length === 0) {
    return extractLineItemsFromBlocks(text);
  }

  return items;
}

function extractQuantityFromLine(line) {
  // Remove the product name portion to avoid matching numbers within it
  // Look for a pattern: number sequences in the line
  // Typical line: "1 Chicken - Tokyo Teriyaki Chicken Jerky... 16023190 90 175.00 ..."
  // We want the quantity which comes after the HSN code

  // Find all numbers in the line
  const numbers = [];
  const numRegex = /\b(\d+(?:\.\d+)?)\b/g;
  let m;
  while ((m = numRegex.exec(line)) !== null) {
    numbers.push({ value: parseFloat(m[1]), index: m.index, raw: m[1] });
  }

  // HSN codes are 6-8 digit numbers like 16023190, 19059030
  // Find the HSN code, then the quantity is the next whole number after it
  for (let i = 0; i < numbers.length; i++) {
    const n = numbers[i];
    if (n.raw.length >= 6 && n.raw.length <= 8 && !n.raw.includes(".")) {
      // This looks like an HSN code - next whole number is likely qty
      if (i + 1 < numbers.length) {
        const next = numbers[i + 1];
        if (!next.raw.includes(".") && next.value > 0 && next.value < 100000) {
          return next.value;
        }
      }
    }
  }

  // Fallback: look for the pattern where qty is a standalone number (not a rate/amount with decimals)
  // after the item description
  const wholeNums = numbers.filter((n) => !n.raw.includes(".") && n.value > 0 && n.value < 100000 && n.raw.length < 6);
  if (wholeNums.length >= 1) {
    // Skip the first number (likely the line item #)
    if (wholeNums.length >= 2) return wholeNums[1].value;
    return wholeNums[0].value;
  }

  return 0;
}

function extractLineItemsFromBlocks(text) {
  const items = [];

  // Try to find item-quantity pairs using a more flexible approach
  // Look for product names and nearby quantities
  for (const [pattern, code] of SKU_PATTERNS) {
    const m = text.match(pattern);
    if (m) {
      // Get text after the match to find the quantity
      const afterMatch = text.slice(m.index + m[0].length, m.index + m[0].length + 200);
      const nums = afterMatch.match(/\b(\d+)\b/g);
      if (nums) {
        // Skip HSN code (6-8 digits), find qty
        for (const numStr of nums) {
          const num = parseInt(numStr);
          if (numStr.length < 6 && num > 0 && num < 100000) {
            items.push({ sku: code, quantity: num });
            break;
          }
        }
      }
    }
  }

  return items;
}

// ─── Split multi-invoice PDF text ────────────────────────────────────────────

function splitInvoices(text) {
  // Split on "TAX INVOICE" headers
  const parts = text.split(/(?=TAX\s*INVOICE)/i);
  return parts.filter((p) => /TAX\s*INVOICE/i.test(p));
}

// ─── Main parse function ─────────────────────────────────────────────────────

export function parseInvoiceText(text) {
  const invoiceTexts = splitInvoices(text);

  // If no "TAX INVOICE" found, treat the whole text as one invoice
  const blocks = invoiceTexts.length > 0 ? invoiceTexts : [text];

  const invoices = [];

  for (const block of blocks) {
    const invoiceNumber = extractInvoiceNumber(block);
    const invoiceDate = extractInvoiceDate(block);
    const { name, location } = extractBillTo(block);
    const platform = detectPlatform(name);
    const lineItems = extractLineItems(block);

    // Only add if we found something meaningful
    if (invoiceNumber || lineItems.length > 0) {
      invoices.push({
        invoice_number: invoiceNumber,
        invoice_date: invoiceDate,
        bill_to_name: name,
        location,
        platform,
        line_items: lineItems,
      });
    }
  }

  return invoices;
}
