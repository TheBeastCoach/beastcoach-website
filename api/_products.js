// The saved Stripe products, so a discount code made in the Stripe Dashboard can be set to work on one product only.
// The first checkout makes the product by itself. If Stripe won't let us save or read it, the checkout still works with
// the name sent inline, exactly as before.
const PRODUCTS = {
  basic: { id: 'basic_beast_12_weeks', name: 'Basic Beast: 12 weeks', description: 'One payment for 12 weeks of the Basic Beast web app. It does not renew.' },
  path: { id: 'discipline_path_90_days', name: 'The Discipline Path', description: '90 days, one thing to do each day. Includes 12 weeks of Basic Beast. One-off purchase, no subscription.' }
};
const P = 'line_items[0][price_data]';

async function createSession(stripeCall, params, key) {
  const product = PRODUCTS[key];
  const saved = Object.assign({}, params, { [P + '[product]']: product.id });
  const inline = Object.assign({}, params, { [P + '[product_data][name]']: product.name, [P + '[product_data][description]']: product.description });
  try { return await stripeCall('POST', 'checkout/sessions', saved); }
  catch (first) {
    try { await stripeCall('POST', 'products', product); return await stripeCall('POST', 'checkout/sessions', saved); }
    catch (second) { return stripeCall('POST', 'checkout/sessions', inline); }
  }
}
module.exports = { PRODUCTS, createSession };
