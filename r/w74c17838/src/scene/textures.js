// Tekstury fasad i dachów: atlas fasad i trzy tekstury powtarzalne (dachówka, tynk, mur) z assets/tekstury/.
// Wczytywane po starcie; do tego czasu — i gdy plik się nie wczyta — shader budynków rysuje fasady sam
// (uTexOn = 0 dla danej tekstury), więc gra działa także bez tych plików. Ścieżki względne (gra w podfolderze).
import * as THREE from 'three';
import { ATLAS } from '../map/facade-atlas.js';

// Poziom jakości: największa anizotropia i połowa wymiaru atlasu na najniższym.
export const TEXTURE_QUALITY = {
  low: { anisotropy: 2, half: true },
  medium: { anisotropy: 4, half: false },
  high: { anisotropy: 8, half: false },
};

// Uniformy wspólne dla materiału budynków; uTexOn = (atlas, dachówka, tynk, mur): 1 po wczytaniu.
export const TEXTURES = {
  uFacade: { value: null }, uTile: { value: null }, uPlaster: { value: null }, uBrick: { value: null },
  uTexOn: { value: new THREE.Vector4(0, 0, 0, 0) },
  // podłoże: asfalt, płyty betonowe, trawa (powtarzalne co 2 m); uGroundOn = (asfalt, płyty, trawa, —)
  uAsphalt: { value: null }, uSlab: { value: null }, uGrass: { value: null },
  uGroundOn: { value: new THREE.Vector4(0, 0, 0, 0) },
};

// Pliki do wczytania na danym poziomie: [{ uniform, slot (składowa uTexOn), file, repeat }].
export function textureFiles(level) {
  const q = TEXTURE_QUALITY[level] || TEXTURE_QUALITY.high;
  return [
    { uniform: 'uFacade', slot: 'x', file: q.half ? ATLAS.half : ATLAS.file, repeat: false },
    { uniform: 'uTile', slot: 'y', file: ATLAS.tiling.dachowka.file, repeat: true },
    { uniform: 'uPlaster', slot: 'z', file: ATLAS.tiling.tynk.file, repeat: true },
    { uniform: 'uBrick', slot: 'w', file: ATLAS.tiling.mur.file, repeat: true },
    { uniform: 'uAsphalt', slot: 'x', on: 'uGroundOn', file: 'asfalt.jpg', repeat: true },
    { uniform: 'uSlab', slot: 'y', on: 'uGroundOn', file: 'plyty.jpg', repeat: true },
    { uniform: 'uGrass', slot: 'z', on: 'uGroundOn', file: 'trawa.jpg', repeat: true },
  ];
}

export const anisotropyFor = (level, max) => Math.max(1, Math.min((TEXTURE_QUALITY[level] || TEXTURE_QUALITY.high).anisotropy, max || 1));

// Wczytuje tekstury (sRGB, mipmapy, anizotropia według poziomu). Zwraca obietnicę z liczbą wczytanych plików.
export function loadTextures(renderer, level, base = 'assets/tekstury/') {
  const loader = new THREE.TextureLoader();
  const aniso = anisotropyFor(level, renderer.capabilities.getMaxAnisotropy());
  return Promise.all(textureFiles(level).map((f) => new Promise((resolve) => {
    loader.load(base + f.file, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = tex.wrapT = f.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = aniso;
      tex.needsUpdate = true;
      TEXTURES[f.uniform].value = tex;
      TEXTURES[f.on || 'uTexOn'].value[f.slot] = 1;
      resolve(1);
    }, undefined, () => resolve(0));       // brak pliku: zostaje rysunek shaderem
  }))).then((done) => done.reduce((a, b) => a + b, 0));
}

// Zmiana poziomu jakości w trakcie gry: tylko anizotropia (atlas zostaje ten, który już jest wczytany).
export function setTextureQuality(renderer, level) {
  const aniso = anisotropyFor(level, renderer.capabilities.getMaxAnisotropy());
  for (const k of ['uFacade', 'uTile', 'uPlaster', 'uBrick', 'uAsphalt', 'uSlab', 'uGrass']) {
    const tex = TEXTURES[k].value;
    if (tex && tex.anisotropy !== aniso) { tex.anisotropy = aniso; tex.needsUpdate = true; }
  }
}
