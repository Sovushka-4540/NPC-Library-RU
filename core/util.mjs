export const copy=x=>x===undefined?undefined:structuredClone(x);
export const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
export const requireThat=(ok,msg)=>{if(!ok)throw new Error(msg);};
export function isDeepEqual(a,b){if(Object.is(a,b))return true;if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&isDeepEqual(a[k],b[k]));}
