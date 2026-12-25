import { readFile } from 'node:fs/promises';
import * as ort from 'onnxruntime-web/wasm';
import { decodeYoloOutput } from '../src/yolo.js';

ort.env.wasm.numThreads = 1;

const modelPath = new URL('../models/yolo11n.onnx', import.meta.url);
const model = await readFile(modelPath);
const tensorPath = process.argv[2];
const session = await ort.InferenceSession.create(model, {
  executionProviders: ['wasm'],
  graphOptimizationLevel: 'all'
});

try {
  if (session.inputNames.length !== 1 || session.outputNames.length !== 1) {
    throw new Error('Expected one image input and one detection output.');
  }
  const tensorData = tensorPath
    ? new Float32Array(await readFile(tensorPath).then((buffer) => {
      if (buffer.byteLength !== 3 * 640 * 640 * Float32Array.BYTES_PER_ELEMENT) {
        throw new Error('Preprocessed sample must contain exactly 3x640x640 float32 values.');
      }
      return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    }))
    : new Float32Array(3 * 640 * 640);
  const tensor = new ort.Tensor('float32', tensorData, [1, 3, 640, 640]);
  const results = await session.run({ [session.inputNames[0]]: tensor });
  const output = results[session.outputNames[0]];
  if (!output || output.dims.join(',') !== '1,84,8400') {
    throw new Error(`Unexpected model output shape: ${output?.dims.join(',') ?? 'missing'}`);
  }
  console.log(`YOLO11n ONNX runtime test passed: ${session.inputNames[0]} -> ${output.dims.join('x')}`);
  if (tensorPath) {
    const metadata = JSON.parse(await readFile(new URL('../public/assets/data/classes.json', import.meta.url), 'utf8'));
    const detections = decodeYoloOutput(output, metadata, 0.25, {
      scale: 1,
      padX: 0,
      padY: 0,
      sourceWidth: 640,
      sourceHeight: 640
    });
    if (!detections.length) throw new Error('No object detections were returned for the supplied test tensor.');
    console.log(`Postprocessing passed: ${detections.length} detections; top class=${detections[0].en} (${detections[0].score.toFixed(3)}).`);
  }
} finally {
  await session.release();
}
