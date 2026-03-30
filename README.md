# Month End Invoice Tally — DOKi Foods

Internal ops tool to automate invoice → dispatch sheet data entry.

## Setup

1. Clone the repo
2. `npm install`
3. `npm run dev` → opens at http://localhost:3000

No API keys or environment variables needed — all parsing runs locally in the browser.

## How to use

1. Upload DOKi invoice PDFs (Zoho format) or CSV/Excel files
2. Click "Extract" — parser reads each invoice and maps to SKU codes
3. Review the table, edit any cells if needed
4. Click "Export .xlsx" to download the dispatch sheet

## Deployment

Deployed on Vercel. No environment variables needed.
