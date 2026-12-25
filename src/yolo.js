import * as ort from 'onnxruntime-web/wasm';

const INPUT_SIZE = 640;
const NMS_IOU_THRESHOLD = 0.45;

ort.env.wasm.numThreads = 1;

export function letterboxFrame(video, canvas) {
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context || !video.videoWidth || !video.videoHeight) {
    throw new Error('Camera frame is not ready.');
  }

  const scale = Math.min(INPUT_SIZE / video.videoWidth, INPUT_SIZE / video.videoHeight);
  const resizedWidth = Math.round(video.videoWidth * scale);
  const resizedHeight = Math.round(video.videoHeight * scale);
  const padX = Math.floor((INPUT_SIZE - resizedWidth) / 2);
  const padY = Math.floor((INPUT_SIZE - resizedHeight) / 2);

  canvas.width = INPUT_SIZE;
  canvas.height = INPUT_SIZE;
  context.fillStyle = 'rgb(114, 114, 114)';
  context.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
  context.drawImage(video, padX, padY, resizedWidth, resizedHeight);

  const pixels = context.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
  const planeSize = INPUT_SIZE * INPUT_SIZE;
  const tensorData = new Float32Array(planeSize * 3);
  for (let index = 0; index < planeSize; index += 1) {
    tensorData[index] = pixels[index * 4] / 255;
    tensorData[planeSize + index] = pixels[index * 4 + 1] / 255;
    tensorData[2 * planeSize + index] = pixels[index * 4 + 2] / 255;
  }

  return {
    input: new ort.Tensor('float32', tensorData, [1, 3, INPUT_SIZE, INPUT_SIZE]),
    scale,
    padX,
    padY,
    sourceWidth: video.videoWidth,
    sourceHeight: video.videoHeight
  };
}

function intersectionOverUnion(first, second) {
  const left = Math.max(first.x1, second.x1);
  const top = Math.max(first.y1, second.y1);
  const right = Math.min(first.x2, second.x2);
  const bottom = Math.min(first.y2, second.y2);
  const intersection = Math.max(0, right - left) * Math.max(0, bottom - top);
  const firstArea = Math.max(0, first.x2 - first.x1) * Math.max(0, first.y2 - first.y1);
  const secondArea = Math.max(0, second.x2 - second.x1) * Math.max(0, second.y2 - second.y1);
  return intersection / (firstArea + secondArea - intersection || 1);
}

export function decodeYoloOutput(output, classes, confidenceThreshold, transform) {
  const dimensions = output.dims;
  if (dimensions.length !== 3 || dimensions[0] !== 1) {
    throw new Error(`Unsupported YOLO11 output shape: [${dimensions.join(', ')}].`);
  }

  const featureFirst = dimensions[1] < dimensions[2];
  const featureCount = featureFirst ? dimensions[1] : dimensions[2];
  const candidateCount = featureFirst ? dimensions[2] : dimensions[1];
  const classCount = featureCount - 4;
  if (classCount < 1 || classes.length !== classCount) {
    throw new Error(`Model has ${classCount} classes but classes.json contains ${classes.length}.`);
  }

  const valueAt = (candidate, feature) => featureFirst
    ? output.data[feature * candidateCount + candidate]
    : output.data[candidate * featureCount + feature];
  const candidates = [];

  for (let candidate = 0; candidate < candidateCount; candidate += 1) {
    let classId = -1;
    let score = 0;
    for (let feature = 4; feature < featureCount; feature += 1) {
      const confidence = valueAt(candidate, feature);
      if (confidence > score) {
        score = confidence;
        classId = feature - 4;
      }
    }
    if (score < confidenceThreshold) continue;

    const centerX = valueAt(candidate, 0);
    const centerY = valueAt(candidate, 1);
    const boxWidth = valueAt(candidate, 2);
    const boxHeight = valueAt(candidate, 3);
    const x1 = Math.max(0, (centerX - boxWidth / 2 - transform.padX) / transform.scale);
    const y1 = Math.max(0, (centerY - boxHeight / 2 - transform.padY) / transform.scale);
    const x2 = Math.min(transform.sourceWidth, (centerX + boxWidth / 2 - transform.padX) / transform.scale);
    const y2 = Math.min(transform.sourceHeight, (centerY + boxHeight / 2 - transform.padY) / transform.scale);
    if (x2 <= x1 || y2 <= y1) continue;

    candidates.push({
      classId,
      en: classes[classId].en,
      ar: classes[classId].ar,
      score,
      x1,
      y1,
      x2,
      y2
    });
  }

  candidates.sort((first, second) => second.score - first.score);
  const detections = [];
  for (const candidate of candidates) {
    const suppressed = detections.some((kept) =>
      kept.classId === candidate.classId &&
      intersectionOverUnion(kept, candidate) > NMS_IOU_THRESHOLD
    );
    if (!suppressed) detections.push(candidate);
    if (detections.length === 30) break;
  }
  return detections;
}

export class YoloDetector {
  static async load(modelUrl) {
    const session = await ort.InferenceSession.create(modelUrl, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all'
    });
    if (session.inputNames.length !== 1 || session.outputNames.length !== 1) {
      await session.release();
      throw new Error('Expected one YOLO11 detection input and one output.');
    }
    return new YoloDetector(session);
  }

  constructor(session) {
    this.session = session;
    this.inputName = session.inputNames[0];
    this.outputName = session.outputNames[0];
    this.canvas = document.createElement('canvas');
  }

  async detect(video, classes, confidenceThreshold) {
    const frame = letterboxFrame(video, this.canvas);
    const results = await this.session.run({ [this.inputName]: frame.input });
    const output = results[this.outputName];
    if (!output) throw new Error('YOLO11 did not return the expected output tensor.');
    return decodeYoloOutput(output, classes, confidenceThreshold, frame);
  }

  async dispose() {
    await this.session.release();
  }
}
