# Real screenshot OCR regression (not a synthetic product image)

Source public post: https://reddit.com/r/Shein/comments/1ldsomt/price_change_at_checkout
Image obtained via image search during this implementation. The full screenshot is a real multi-product SHEIN cart, 1419 × 2587. This fixture is ONLY a crop of its first product: left 150, top 420, width 1230, height 485. No labels/prices were drawn, edited, upscaled or synthesized.

Visually verified content in this crop: `SHEIN Clasi Plus Size Women Button De...`, selected variant `Black / 22(3XL)`, current visible price `£4.34`, crossed-out price `£16.99`. Text OCR alone cannot safely prove a strike-through or distinguish a payment/account price. Both prices must remain review candidates; no automatically approved sale price.

Observed real Tesseract eng+ara result: confidence 88, both prices found, Black and 22(3XL) found; incomplete title and OCR artifacts remain editable. The `Estimated -74%` display was misread `-7496`: do NOT manufacture a 74% discount from this recognition result. `Lower than 99% paid` is a comparison, NOT a discount to apply.

This is public reference material, not owner/customer production data, a live SHEIN API, an account login, or an installed desktop extension test. Used solely for a small reproducible OCR regression test. Synthetic UI fixtures remain separately labeled.
