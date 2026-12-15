# Liwa Date Palm Digital Twin (Team Invicta, Tatweer Hackathon, Environment track)

A live virtual copy of one date farm plot in Liwa. It warns the farmer when salt is building up and says how much to water.

**Live demo:** [https://ahmedzak50.github.io/invicta-liwa-twin-env/](https://ahmedzak50.github.io/Invicta-liwa-twin/)

## What it does
Enter a soil moisture and salinity (ECe) reading, from a low-cost sensor or a handheld meter. The twin then shows:

1. **How much water the crop needs** (mm/day and litres per tree), from reference ET (live Liwa forecast via Open-Meteo, with a typical-month fallback) x Kc 0.95.
2. **Whether soil moisture is sufficient**, against a salinity-adjusted irrigation trigger.
3. **Whether soil salinity is increasing**, from the measured trend and a 14-day model forecast.
4. **How irrigation frequency should change with water salinity** (table for ECw 1 to 8 dS/m).
5. **Whether extra leaching is required**, with the flushing depth the model estimates.
6. **What-if:** "water as usual" vs "water 20% less", with predicted salt level, moisture and chart.
7. **Arabic alert**, for example: الملوحة في ارتفاع، أضف ريّة غسيل.

## Model (model.js)
Daily root-zone water and salt balance, root depth 1 m, sandy soil (FC 12%, WP 4%).
- Crop water: ETc = ET0 x Kc (FAO-56, date palm Kc 0.95).
- Salt state S = ECe x saturation water. Irrigation adds ECw x depth. Drainage above field capacity removes salt at the soil-water concentration (well-mixed assumption, conservative for sand).
- Date palm tolerance: ECe threshold 4.0 dS/m, 3.6% yield loss per dS/m above (FAO-29).
- Leaching requirement: LR = ECw / (5 x ECe_threshold - ECw), capped at 60% (FAO-29).
- Irrigation interval: allowed depletion shrinks as water gets saltier (50% / 40% / 30% / 25% of available water). This is a heuristic, not a measured law.
- Flushing depth: smallest one-off irrigation that brings ECe to min(75% of threshold, 90% of current).
- Each new reading resets the model state to the measured values.

## Assumptions and limits
- Soil and root parameters are typical values, not measured on the plot. Edit them in `model.js` (`DEFAULTS`).
- Salinity input must be ECe in dS/m. Handheld meters that read 1:5 extract or bulk EC need converting for your soil first.
- Decision support only; check with a local agronomist.

## Run it
Open `index.html` in a browser (no build step), or use GitHub Pages. Tests: `node test.js`.

## Files
- `index.html` dashboard
- `model.js` water and salt model
- `test.js` unit tests for the model
- `TESTING.md` log of the real people who tested the working core
