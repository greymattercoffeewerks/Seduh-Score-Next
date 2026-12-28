import { post, rpc } from '../_shared/payment/http.js';
import { handleRequest as callback } from '../billing-callback/handler.js';
export const handleRequest = post(async (req, d) => {
  const {
    data: { user },
  } = await d.caller.auth.getUser();
  if (!user) throw Error();
  const {
    org,
    sku,
    event = null,
    offset = null,
    code = null,
    name,
    country = null,
  } = await req.json();
  // The organisation's country goes on its receipt numbers for good, so it is set once, here, by an owner or organiser.
  if (country !== null)
    await rpc(d.service, 'billing_set_country', {
      p_actor: user.id,
      p_org: org,
      p_country: country,
    });
  const order = await rpc(d.service, 'billing_checkout', {
    p_actor: user.id,
    p_org: org,
    p_sku: sku,
    p_event: event,
    p_offset: offset,
    p_code: code,
    p_name: name,
  });
  if (order.redirectUrl) return { redirectUrl: order.redirectUrl };
  const checkout = await d.adapter.createCheckout({
    ...order,
    description: sku,
    customerEmail: user.email,
    returnUrl: d.billing,
  });
  const { providerRef, successIndicator, redirectUrl } = checkout;
  await rpc(d.service, 'billing_attach', {
    p_id: order.orderId,
    p_ref: providerRef,
    p_indicator: successIndicator,
    p_link: redirectUrl,
  });
  // Simulate the unsigned GET entirely server-side. The browser sees only the Billing URL.
  if (d.adapter.id === 'fake' && d.mode !== 'abandon') {
    const query = new URLSearchParams({ OrderId: providerRef, successIndicator, Message: 'Test' });
    const fire = () => callback(new Request('https://fake.invalid/?' + query), d);
    await fire();
    if (d.mode === 'double') await fire();
  }
  return { redirectUrl };
});
