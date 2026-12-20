# EMI Calculator

A lightweight, mobile-friendly EMI calculator for exploring loan payments, repayment time and total interest.

**Live app:** [uditaswal.github.io/emi_calculator](https://uditaswal.github.io/emi_calculator/)

## Features

- Open **Presets** to show the slide-out preset sidebar; loan inputs and results stay visible in the main content area.
- Calculate a monthly EMI from a loan amount, annual interest rate and tenure, or estimate the payoff time from a target EMI.
- Explore down payments, extra monthly repayments, interest savings and a year-by-year repayment schedule.
- Enter amounts in ₹, hundred, thousand, lakh, crore, million or billion. Typed values can go past the slider range.
- Units match automatically (can be switched off): price, loan and down payment share one unit, and monthly amounts share another. An amount that would read below 0.1 uses the next smaller unit.
- Type a purchase price to see how much is still to be arranged, or in excess, after the down payment and loan (in EMI mode, after what the EMI can repay in the target tenure).
- Subtract rent or other income that offsets the EMI to get your net monthly payment.
- Check the net monthly payment as a share of take-home income.
- Light theme by default, with an optional black and grey dark theme. Your last inputs are remembered in the browser.
- Start from example presets for a Thar, Baleno and common loan amounts.
- Add, edit and delete personal presets. They are saved in the current browser.
- Export personal presets as JSON and import them on another device. Importing merges presets by name.
- Responsive layout with no third-party libraries or build step.

Vehicle presets are illustrative examples, not current vehicle prices or lender quotes. Use **Add preset** to save a customized scenario.

## Run locally

Open `index.html` in a browser, or serve this folder with any static file server. No dependencies or build tools are required.

## Deploy with GitHub Pages

This is a static site (`index.html`, `styles.css`, `app.js`) and can be served directly by GitHub Pages:

1. Open the repository’s **Settings → Pages**.
2. Select the `main` branch and `/ (root)` as the publishing source.
3. Save. GitHub Pages will publish `index.html` at the live link above.

## Preset storage and transfer

Custom presets are stored in the browser’s local storage for this site. Use **Export my presets** to download a JSON backup, then **Import presets** on another device. Presets with matching names are replaced by the imported version; other saved presets remain.

## Calculation notes

The calculator uses a monthly reducing-balance model with a constant annual interest rate. Actual lender calculations, floating rates, fees, insurance, taxes and other costs may differ. The affordability check is a budgeting aid, not a lending decision or financial advice.
