/* Lector STL (ASCII y binario) para vista previa en el navegador. */
(function (global) {
  "use strict";

  function isBinary(buffer) {
    if (buffer.byteLength < 84) return false;
    const view = new DataView(buffer);
    const faces = view.getUint32(80, true);
    const expected = 84 + faces * 50;
    if (expected === buffer.byteLength) return true;
    const head = new TextDecoder("ascii").decode(new Uint8Array(buffer, 0, Math.min(80, buffer.byteLength)));
    return !/^\s*solid/i.test(head);
  }

  function parseBinary(buffer) {
    const view = new DataView(buffer);
    const faces = view.getUint32(80, true);
    const positions = new Float32Array(faces * 9);
    const normals = new Float32Array(faces * 9);
    let o = 84;
    for (let i = 0; i < faces; i++) {
      const nx = view.getFloat32(o, true);
      const ny = view.getFloat32(o + 4, true);
      const nz = view.getFloat32(o + 8, true);
      o += 12;
      for (let v = 0; v < 3; v++) {
        const idx = i * 9 + v * 3;
        positions[idx] = view.getFloat32(o, true);
        positions[idx + 1] = view.getFloat32(o + 4, true);
        positions[idx + 2] = view.getFloat32(o + 8, true);
        normals[idx] = nx;
        normals[idx + 1] = ny;
        normals[idx + 2] = nz;
        o += 12;
      }
      o += 2;
    }
    return { positions, normals, faces };
  }

  function parseAscii(text) {
    const positions = [];
    const normals = [];
    const faceRe = /facet\s+normal\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)[\s\S]*?outer\s+loop([\s\S]*?)endloop/gi;
    let m;
    while ((m = faceRe.exec(text))) {
      const nx = parseFloat(m[1]);
      const ny = parseFloat(m[2]);
      const nz = parseFloat(m[3]);
      const verts = [];
      const vRe = /vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)/gi;
      let vm;
      while ((vm = vRe.exec(m[4]))) {
        verts.push(parseFloat(vm[1]), parseFloat(vm[2]), parseFloat(vm[3]));
      }
      if (verts.length >= 9) {
        for (let i = 0; i < 9; i++) positions.push(verts[i]);
        for (let i = 0; i < 3; i++) normals.push(nx, ny, nz);
      }
    }
    return {
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      faces: positions.length / 9,
    };
  }

  function boundsOf(positions) {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i], y = positions[i + 1], z = positions[i + 2];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    return {
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
      size: [maxX - minX, maxY - minY, maxZ - minZ],
      center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
    };
  }

  function parseStl(buffer) {
    const data = isBinary(buffer)
      ? parseBinary(buffer)
      : parseAscii(new TextDecoder("utf-8").decode(buffer));
    if (!data.faces) throw new Error("El archivo STL no tiene triángulos.");
    data.bounds = boundsOf(data.positions);
    return data;
  }

  global.CajasFunkoStl = { parseStl };
})(window);
