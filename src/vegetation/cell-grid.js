// Pure grid primitives shared with placement workers.
const quarter = Math.PI / 4;

export function mixBits(x) {
  x = Math.imul(x ^ x >>> 16,0x7feb352d);
  x = Math.imul(x ^ x >>> 15,0x846ca68b);
  return (x ^ x >>> 16) >>> 0;
}

export function direction(face,x,y,n,out) {
  const axis = face >> 1;
  out.setComponent(axis,face & 1 ? -1 : 1);
  out.setComponent((axis+1)%3,Math.tan((2*x/n-1)*quarter));
  out.setComponent((axis+2)%3,Math.tan((2*y/n-1)*quarter));
  return out.normalize();
}
