import { describe, expect, it } from 'vitest';
import { tierFor, type Device, type Tier } from '../src/render/quality.ts';

const angle = (maker: string, name: string) => `ANGLE (${maker}, ${name} Direct3D11 vs_5_0 ps_5_0, D3D11)`;

describe('first guess at the picture', () => {
  const desk = (gpu: string, o: Partial<Device> = {}): Tier =>
    tierFor({ touch: false, cores: 8, memory: 8, screen: [1920, 1080], ratio: 1, gpu, ...o });

  it.each<[string, Tier]>([
    [angle('NVIDIA', 'NVIDIA GeForce RTX 3060 Laptop GPU (0x00002560)'), 'high'],
    [angle('NVIDIA', 'NVIDIA GeForce RTX 4070 (0x00002786)'), 'high'],
    [angle('NVIDIA', 'NVIDIA GeForce GTX 1660 SUPER (0x000021C4)'), 'high'],
    ['ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar', 'high'],
    ['NVIDIA GeForce RTX 2070/PCIe/SSE2', 'high'],
    ['NVIDIA RTX A2000 12GB/PCIe/SSE2', 'high'],
    [angle('AMD', 'AMD Radeon RX 6700 XT (0x000073DF)'), 'high'],
    [angle('AMD', 'Radeon RX 580 Series (0x000067DF)'), 'high'],
    ['ANGLE (ATI Technologies Inc., AMD Radeon Pro 5500M OpenGL Engine, OpenGL 4.1)', 'high'],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)', 'high'],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)', 'high'],
    ['Apple M1, or similar', 'high'],
    [angle('Intel', 'Intel(R) Arc(TM) A770 Graphics (0x000056A0)'), 'high'],
    [angle('Intel', 'Intel(R) Arc(TM) B580 Graphics (0x0000E20B)'), 'high'],
    // Built into the processor.
    [angle('Intel', 'Intel(R) UHD Graphics 620 (0x00003EA0)'), 'medium'],
    [angle('Intel', 'Intel(R) Iris(R) Xe Graphics (0x000046A6)'), 'medium'],
    [angle('Intel', 'Intel(R) Arc(TM) Graphics (0x00007D55)'), 'medium'],
    [angle('Intel', 'Intel(R) Arc(TM) 140V GPU (16GB) (0x000064A0)'), 'medium'],
    ['Mesa Intel(R) UHD Graphics 630 (CFL GT2)', 'medium'],
    [angle('AMD', 'AMD Radeon(TM) Graphics (0x00001638)'), 'medium'],
    [angle('AMD', 'AMD Radeon(TM) RX Vega 10 Graphics (0x000015D8)'), 'medium'],
    [angle('AMD', 'AMD Radeon 780M Graphics (0x000015BF)'), 'medium'],
    [angle('AMD', 'AMD Radeon(TM) Vega 8 Graphics (0x000015D8)'), 'medium'],
    [angle('Qualcomm', 'Qualcomm(R) Adreno(TM) X1-85 GPU (0x41333430)'), 'medium'],
    [angle('NVIDIA', 'NVIDIA GeForce MX150 (0x00001D10)'), 'medium'],
    [angle('NVIDIA', 'NVIDIA GeForce GT 1030 (0x00001D01)'), 'medium'],
    // Hidden names.
    ['Apple GPU', 'medium'],
    ['WebKit WebGL', 'medium'],
    ['Mozilla', 'medium'],
    ['', 'medium'],
    // No graphics unit at all.
    ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)', 'low'],
    ['llvmpipe (LLVM 15.0.7, 256 bits)', 'low'],
    [angle('Microsoft', 'Microsoft Basic Render Driver (0x0000008C)'), 'low'],
  ])('%s: %s', (gpu, tier) => expect(desk(gpu)).toBe(tier));

  it('asks for a processor and memory to go with the card', () => {
    const card = angle('NVIDIA', 'NVIDIA GeForce RTX 3060 (0x00002503)');
    expect(desk(card, { memory: 4 })).toBe('medium');
    expect(desk(card, { cores: 4 })).toBe('medium');
    // Firefox and Safari do not tell the memory.
    expect(desk(card, { memory: undefined })).toBe('high');
  });

  const phone = (screen: [number, number], ratio: number, o: Partial<Device> = {}): Tier =>
    tierFor({ touch: true, cores: 4, screen, ratio, gpu: 'Apple GPU', ...o });
  it.each<[string, [number, number], number, Tier]>([
    ['iPhone SE, 1st', [320, 568], 2, 'low'],
    ['iPhone 8', [375, 667], 2, 'low'],
    ['iPhone 8 Plus', [414, 736], 3, 'low'],
    ['iPhone X', [375, 812], 3, 'low'],
    ['iPhone XR', [414, 896], 2, 'low'],
    ['iPhone 12', [390, 844], 3, 'medium'],
    ['iPhone 15 Pro', [393, 852], 3, 'medium'],
    ['iPhone 16 Pro Max', [440, 956], 3, 'medium'],
    ['iPad, 6th', [768, 1024], 2, 'low'],
    ['iPad, 9th', [810, 1080], 2, 'low'],
    ['iPad Air, 3rd', [834, 1112], 2, 'low'],
    ['iPad Air, 4th', [820, 1180], 2, 'medium'],
    ['iPad Pro 12.9', [1024, 1366], 2, 'medium'],
  ])('%s', (_, screen, ratio, tier) => {
    expect(phone(screen, ratio)).toBe(tier);
    // Held sideways, and whatever number of cores Safari admits to.
    expect(phone([screen[1], screen[0]], ratio, { cores: 2 })).toBe(tier);
  });

  it('believes an Android phone that tells its memory', () => {
    const android = (o: Partial<Device>) => phone([412, 915], 2.625, { gpu: 'Adreno (TM) 740', ...o });
    expect(android({ memory: 8, cores: 8 })).toBe('medium');
    expect(android({ memory: 4, cores: 8 })).toBe('low');
    expect(android({ memory: 8, cores: 4 })).toBe('low');
    // Firefox does not tell.
    expect(android({ cores: 8 })).toBe('medium');
    expect(android({ cores: 4 })).toBe('low');
  });
});
