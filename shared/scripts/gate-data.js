// REQ-AW-VERIFY. Inspect only own data properties. Reading a getter or
// accepting an inherited verdict could make the saved evidence disagree.
import {isProxy} from 'node:util/types';

function dataProperty(value, key) {
  const entry = Object.getOwnPropertyDescriptor(value, key);
  return entry?.enumerable && Object.hasOwn(entry, 'value');
}

export function record(value) {
  if (!value || typeof value !== 'object' || isProxy(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null) &&
    Reflect.ownKeys(value).every(key => typeof key === 'string' && dataProperty(value, key));
}

export function list(value) {
  if (isProxy(value) || !Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype ||
      Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index++) {
    if (!dataProperty(value, index)) return false;
  }
  return true;
}
