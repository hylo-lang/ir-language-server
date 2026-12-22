// Records what the core computes as what both cores must compute.

import { writeFileSync } from 'node:fs';
import { goldenFile, goldens } from './goldens.ts';

writeFileSync(goldenFile, goldens());
