import { sample } from './sample.js';
import { plan } from './pipeline.js';
import { views } from './views.js';
import { controls } from './controls.js';
import { fillSample } from './fillsample.js';
import { fillViews } from './fillviews.js';
export const product = { sample, load: plan, views, controls, fillSample, fillViews };
