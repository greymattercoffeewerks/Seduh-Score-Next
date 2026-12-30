// Composition root for /bts/ (Behind the Seduh). Static page; no router, auth or competition code.
import { enhanceBts } from './bts.js';
import { mountBtsFrame } from './btsFrame.js';
import { mountBtsProducts } from './btsProducts.js';

mountBtsFrame(document.body);
mountBtsProducts(document.body);
enhanceBts(document.body);
