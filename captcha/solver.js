// Browser-compatible CAPTCHA solver
// Uses neural network from bitmaps.js

const WIDTH = 200;
const HEIGHT = 40;
const NUM_CHARACTERS = 6;
const LABELS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// Get weights and biases from bitmaps (will be set when bitmaps loads)
let weights, biases;

// Wait for bitmaps to load and initialize
function initSolver() {
    if (window.bitmaps && window.bitmaps.weights && window.bitmaps.biases) {
        weights = window.bitmaps.weights;
        biases = window.bitmaps.biases;
        console.log('Solver initialized successfully');
    } else {
        console.error('bitmaps not available');
    }
}

// Try to initialize immediately or wait
if (window.bitmaps && window.bitmaps.weights) {
    initSolver();
} else {
    // Wait for bitmaps to load (check more frequently)
    const checkInterval = setInterval(() => {
        if (window.bitmaps && window.bitmaps.weights) {
            initSolver();
            clearInterval(checkInterval);
        }
    }, 5); // Check every 5ms instead of 10ms
    
    // Timeout after 3 seconds
    setTimeout(() => {
        if (!weights) {
            console.error('Failed to load bitmaps');
            clearInterval(checkInterval);
        }
    }, 3000);
}

// Convert JPEG to pixel data using canvas
const decodeImage = (dataUri) => {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = WIDTH;
            canvas.height = HEIGHT;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, WIDTH, HEIGHT);
            const imageData = ctx.getImageData(0, 0, WIDTH, HEIGHT);
            resolve(imageData.data);
        };
        img.onerror = reject;
        img.src = dataUri;
    });
};

// Combined "colored-and-not-bright" feature: min(saturation, 255 - luminance).
// A text pixel must be BOTH saturated (a real color, not greyish noise) AND
// dark relative to the background (low luminance). On the original white-bg
// training data this matches saturation almost exactly (background is bright
// AND unsaturated -> 0; colored text is saturated AND darker -> high). On
// yellow-bg captchas it suppresses the background (saturated but bright,
// invLum~30), the grid (greyish, sat~15) and the pink/red strikethroughs
// (low sat, bright), while keeping the blue/red/green text (sat~250,
// invLum~200) at full strength.
const saturation = (data) => {
    const feat = new Array(data.length / 4);
    for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const max = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const min = r < g ? (r < b ? r : b) : (g < b ? g : b);
        const sat = max === 0 ? 0 : Math.round(((max - min) * 255) / max);
        const invLum = 255 - Math.round(0.299 * r + 0.587 * g + 0.114 * b);
        feat[i / 4] = sat < invLum ? sat : invLum;
    }
    const img = new Array(HEIGHT);
    for (let row = 0; row < HEIGHT; row += 1) {
        img[row] = new Array(WIDTH);
        for (let col = 0; col < WIDTH; col += 1) {
            img[row][col] = feat[row * WIDTH + col] ?? 0;
        }
    }
    const blocks = new Array(NUM_CHARACTERS);
    for (let i = 0; i < NUM_CHARACTERS; i += 1) {
        const x1 = (i + 1) * 25 + 2;
        const y1 = 7 + 5 * (i % 2) + 1;
        const x2 = (i + 2) * 25 + 1;
        const y2 = 35 - 5 * ((i + 1) % 2);
        blocks[i] = img.slice(y1, y2).map((row) => row.slice(x1, x2));
    }
    return blocks;
};

const preImg = (img) => {
    let avg = 0;
    for (let i = 0; i < img.length; i += 1) {
        for (let j = 0; j < img[0].length; j += 1) {
            avg += img[i][j];
        }
    }
    avg /= img.length * img[0].length;
    const bits = new Array(img.length);
    for (let i = 0; i < img.length; i += 1) {
        bits[i] = new Array(img[0].length);
        for (let j = 0; j < img[0].length; j += 1) {
            bits[i][j] = img[i][j] > avg ? 1 : 0;
        }
    }
    return bits;
};

const flatten = (arr) => {
    const bits = new Array(arr.length * arr[0].length);
    for (let i = 0; i < arr.length; i += 1) {
        for (let j = 0; j < arr[0].length; j += 1) {
            bits[i * arr[0].length + j] = arr[i][j];
        }
    }
    return bits;
};

const matMul = (a, b) => {
    const x = a.length;
    const z = a[0].length;
    const y = b[0].length;
    const product = Array.from({ length: x }, () => new Array(y).fill(0));
    for (let i = 0; i < x; i += 1) {
        for (let j = 0; j < y; j += 1) {
            let sum = 0;
            for (let k = 0; k < z; k += 1) {
                sum += a[i][k] * b[k][j];
            }
            product[i][j] = sum;
        }
    }
    return product;
};

const matAdd = (a, b) => {
    const c = new Array(a.length);
    for (let i = 0; i < a.length; i += 1) {
        c[i] = a[i] + b[i];
    }
    return c;
};

const maxSoft = (a) => {
    const n = [...a];
    let sum = 0;
    for (let i = 0; i < n.length; i += 1) {
        sum += Math.exp(n[i]);
    }
    for (let i = 0; i < n.length; i += 1) {
        n[i] = Math.exp(a[i]) / sum;
    }
    return n;
};

const solveBlocks = (blocks) => {
    let output = '';
    for (let i = 0; i < blocks.length; i += 1) {
        let block = preImg(blocks[i]);
        block = [flatten(block)];
        block = matMul(block, weights);
        block = matAdd(...block, biases);
        block = maxSoft(block);
        const index = block.indexOf(Math.max(...block));
        output += LABELS[index] || '?';
    }
    return output;
};

const solveCaptchaFromBase64 = async (dataUri) => {
    if (!weights || !biases) {
        throw new Error('Solver not initialized yet. Weights and biases not loaded.');
    }
    const data = await decodeImage(dataUri);
    const blocks = saturation(data);
    return solveBlocks(blocks);
};

// Make it available globally
window.solveCaptchaFromBase64 = solveCaptchaFromBase64;

