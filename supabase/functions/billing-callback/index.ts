import { serve } from '../_shared/payment/runtime.ts';
import { handleRequest } from './handler.js';
serve(handleRequest);
