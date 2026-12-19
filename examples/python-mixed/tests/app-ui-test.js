import test from 'node:test';
import assert from 'node:assert/strict';
import {label} from '../webapp/static/app.js';

test('label', () => assert.equal(label('user'), 'User'));
