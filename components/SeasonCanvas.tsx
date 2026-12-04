'use client';

import { useEffect, useRef } from 'react';

type Particle = { x: number; y: number; speed: number; drift: number; size: number; phase: number };

// Deliberately low resolution: the browser scales this canvas without smoothing,
// producing the pixel-art texture from the reference scene.
const PIXEL_WIDTH = 140;
const PIXEL_HEIGHT = 92;

const seasons = [
  { sky: ['#6aa7c8', '#d9f1d0'], ground: ['#2e6b31', '#8fc84d'], water: ['#287b8a', '#9be4dc'], leaf: '#72b83f', fall: 0.7 },
  { sky: ['#637b85', '#e7b37d'], ground: ['#574522', '#b97a2d'], water: ['#386b72', '#a7c6bd'], leaf: '#e8892f', fall: 0.6 },
  { sky: ['#67798b', '#dce9f0'], ground: ['#aebcc1', '#f4f8fa'], water: ['#41637b', '#b6d5e4'], leaf: '#f5fbff', fall: 1 },
  { sky: ['#65a6a0', '#f8e2c5'], ground: ['#3c853d', '#a7d95d'], water: ['#2d8796', '#a5e7df'], leaf: '#f5a4c2', fall: 0.8 }
];

export default function SeasonCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const random = (count: number): Particle[] => Array.from({ length: count }, () => ({
      x: Math.random(), y: Math.random(), speed: 0.02 + Math.random() * 0.05,
      drift: (Math.random() - 0.5) * 0.035, size: 1 + Math.random() * 3, phase: Math.random() * 7
    }));
    const particles = random(150);
    let frame = 0;
    let last = performance.now();

    const resize = () => {
      canvas.width = PIXEL_WIDTH;
      canvas.height = PIXEL_HEIGHT;
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.imageSmoothingEnabled = false;
    };
    resize();
    window.addEventListener('resize', resize);

    const color = (hex: string) => {
      const value = hex.slice(1);
      return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
    };
    const blend = (a: string, b: string, amount: number) => {
      const from = color(a); const to = color(b);
      return `rgb(${from.map((value, index) => Math.round(value + (to[index] - value) * amount)).join(',')})`;
    };

    const draw = (now: number) => {
      const width = PIXEL_WIDTH; const height = PIXEL_HEIGHT;
      const elapsed = (now - last) / 1000; last = now;
      const time = now / 1000;
      const cycle = ((time / 8) % 4 + 4) % 4;
      const index = Math.floor(cycle); const next = (index + 1) % 4;
      const transition = Math.min(1, Math.max(0, (cycle - index - 0.35) / 0.55));
      const season = seasons[index]; const upcoming = seasons[next];
      const sky = context.createLinearGradient(0, 0, 0, height);
      sky.addColorStop(0, blend(season.sky[0], upcoming.sky[0], transition));
      sky.addColorStop(1, blend(season.sky[1], upcoming.sky[1], transition));
      context.fillStyle = sky; context.fillRect(0, 0, width, height);

      const horizon = height * 0.61;
      context.fillStyle = blend(season.water[0], upcoming.water[0], transition);
      context.fillRect(0, horizon, width, height * 0.2);
      context.fillStyle = blend(season.ground[0], upcoming.ground[0], transition);
      context.fillRect(0, height * 0.81, width, height * 0.19);

      context.globalAlpha = 0.14;
      context.strokeStyle = '#ffffff'; context.lineWidth = 1;
      for (let line = 0; line < 8; line += 1) {
        context.beginPath();
        for (let x = -20; x < width + 20; x += 12) context.lineTo(x, horizon + 18 + line * 17 + Math.sin(x * 0.018 + time * 1.4 + line) * 5);
        context.stroke();
      }
      context.globalAlpha = 1;

      context.fillStyle = blend(season.leaf, upcoming.leaf, transition);
      context.globalAlpha = 0.2;
      for (let x = -20; x < width; x += 34) {
        const canopy = 65 + Math.sin(x * 0.04 + time) * 22;
        context.beginPath(); context.arc(x, canopy, 55 + Math.sin(x) * 8, 0, Math.PI * 2); context.fill();
      }
      context.globalAlpha = 1;

      const fall = season.fall + (upcoming.fall - season.fall) * transition;
      context.fillStyle = blend(season.leaf, upcoming.leaf, transition);
      const weather = index === 2 ? 'snow' : index === 1 ? 'leaves' : 'rain';
      for (const particle of particles) {
        if (particle.y > 1) particle.y = -0.02;
        if (!reducedMotion) { particle.y += particle.speed * elapsed; particle.x = (particle.x + particle.drift * elapsed + 1) % 1; }
        if (particle.y > fall || fall === 0) continue;
        context.globalAlpha = 0.35 + Math.sin(time * 2 + particle.phase) * 0.2;
        if (weather === 'rain') {
          context.strokeStyle = '#d8f5ff'; context.lineWidth = 0.45;
          context.beginPath(); context.moveTo(particle.x * width, particle.y * height); context.lineTo(particle.x * width - 1, particle.y * height + 3); context.stroke();
        } else {
          context.beginPath(); context.arc(particle.x * width, particle.y * height, weather === 'snow' ? particle.size : 1.1, 0, Math.PI * 2); context.fill();
        }
      }
      // Port of the sample's halftone renderer: every low-resolution cell becomes
      // a colored dot over a nearly-black screen background.
      const pixels = context.getImageData(0, 0, width, height).data;
      context.fillStyle = '#060a08';
      context.fillRect(0, 0, width, height);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const offset = (y * width + x) * 4;
          const red = pixels[offset];
          const green = pixels[offset + 1];
          const blue = pixels[offset + 2];
          const luminance = (red * 0.299 + green * 0.587 + blue * 0.114) / 255;
          const radius = 0.12 + 0.43 * Math.sqrt(Math.max(0, luminance));
          if (radius <= 0.13) continue;
          context.fillStyle = `rgb(${red},${green},${blue})`;
          context.beginPath();
          context.arc(x + 0.5, y + 0.5, radius, 0, Math.PI * 2);
          context.fill();
        }
      }
      context.globalAlpha = 1;
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', resize); };
  }, []);

  return <canvas ref={canvasRef} className="season-canvas" aria-hidden="true" />;
}
