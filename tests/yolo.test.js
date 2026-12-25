import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeYoloOutput } from '../src/yolo.js';

const classes = [
  { id: 0, en: 'person', ar: 'شخص' },
  { id: 1, en: 'bus', ar: 'حافلة' }
];
const transform = {
  scale: 1,
  padX: 0,
  padY: 0,
  sourceWidth: 640,
  sourceHeight: 640
};

function outputTensor(featureFirst) {
  const featureCount = 6;
  const candidateCount = 100;
  const dimensions = featureFirst
    ? [1, featureCount, candidateCount]
    : [1, candidateCount, featureCount];
  const data = new Float32Array(featureCount * candidateCount);
  const write = (candidate, feature, value) => {
    const index = featureFirst
      ? feature * candidateCount + candidate
      : candidate * featureCount + feature;
    data[index] = value;
  };

  [[100, 100, 60, 60, 0.9, 0.1], [102, 102, 60, 60, 0.8, 0.2], [300, 300, 50, 50, 0.1, 0.85]]
    .forEach((values, candidate) => values.forEach((value, feature) => write(candidate, feature, value)));
  return { dims: dimensions, data };
}

test('decodes YOLO feature-first output and applies class-aware NMS', () => {
  const detections = decodeYoloOutput(outputTensor(true), classes, 0.25, transform);
  assert.equal(detections.length, 2);
  assert.equal(detections[0].en, 'person');
  assert.equal(detections[0].ar, 'شخص');
  assert.equal(detections[1].en, 'bus');
});

test('decodes transposed YOLO output layout', () => {
  const detections = decodeYoloOutput(outputTensor(false), classes, 0.25, transform);
  assert.equal(detections.length, 2);
  assert.deepEqual(detections.map((item) => item.classId), [0, 1]);
});

test('rejects class metadata that does not match the model output', () => {
  assert.throws(
    () => decodeYoloOutput(outputTensor(true), classes.slice(0, 1), 0.25, transform),
    /classes\.json contains 1/
  );
});
