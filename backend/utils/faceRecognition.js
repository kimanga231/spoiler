const path = require('path');
const fs = require('fs');
const canvas = require('canvas');
const faceapi = require('face-api.js');

// Patch the environment for Node.js
const { Canvas, Image, ImageData } = canvas;
faceapi.env.monkeyPatch({ Canvas, Image, ImageData });

const WEIGHTS_PATH = path.join(__dirname, '../weights');
let modelsLoaded = false;

/**
 * Load models if they haven't been loaded yet
 */
const loadModels = async () => {
  if (modelsLoaded) return;

  try {
    console.log('Loading FaceAPI models...');
    // Load TinyFaceDetector for better performance on CPU
    await faceapi.nets.tinyFaceDetector.loadFromDisk(WEIGHTS_PATH);
    await faceapi.nets.faceLandmark68Net.loadFromDisk(WEIGHTS_PATH);
    await faceapi.nets.faceRecognitionNet.loadFromDisk(WEIGHTS_PATH);
    // Load SSD Mobilenet as fallback for better accuracy
    await faceapi.nets.ssdMobilenetv1.loadFromDisk(WEIGHTS_PATH); 
    modelsLoaded = true;
    console.log('FaceAPI models loaded successfully');
  } catch (error) {
    console.error('Error loading FaceAPI models:', error);
    throw error;
  }
};

/**
 * Compares two face images to determine if they match
 * @param {string} sourceImagePath - Path to the trusted profile picture (relative to public folder or absolute)
 * @param {string} targetImagePath - Path to the verification selfie (relative to public folder or absolute)
 * @returns {Promise<boolean>} - True if faces match
 */
const compareFaces = async (sourceImagePath, targetImagePath) => {
  try {
    await loadModels();

    // Resolve absolute paths
    // Images might be stored in 'public/uploads/...' so we need to handle paths correctly
    const resolvePath = (imgStr) => {
      // If it's already a full Windows path (e.g. C:\Users\...), leave it
      if (path.isAbsolute(imgStr) && fs.existsSync(imgStr)) return imgStr;
      
      // Remove leading slash if present to join correctly with __dirname
      const cleanPath = imgStr.startsWith('/') || imgStr.startsWith('\\') ? imgStr.substring(1) : imgStr;
      
      // Construct path relative to public folder
      // backend/utils/../public/uploads/...
      return path.join(__dirname, '../public', cleanPath);
    };

    const sourcePath = resolvePath(sourceImagePath);
    const targetPath = resolvePath(targetImagePath);

    if (!fs.existsSync(sourcePath)) {
      console.error(`Source image not found: ${sourcePath}`);
      return false;
    }
    if (!fs.existsSync(targetPath)) {
      console.error(`Target image not found: ${targetPath}`);
      return false;
    }

    console.log(`[FaceAPI] Comparing:\nSource: ${sourcePath}\nTarget: ${targetPath}`);

    // Load images
    console.log('[FaceAPI] Loading images into memory...');
    const sourceImage = await canvas.loadImage(sourcePath);
    const targetImage = await canvas.loadImage(targetPath);
    console.log('[FaceAPI] Images loaded. Starting face detection...');

    // Helper to detect face with fallback
    const detectFace = async (image, name) => {
      // Try TinyFaceDetector first (fast)
      // Lowering threshold slightly to catch more faces
      const tinyOptions = new faceapi.TinyFaceDetectorOptions({ scoreThreshold: 0.3 });
      
      console.log(`[FaceAPI] Detecting face in ${name} image using TinyFaceDetector...`);
      let detection = await faceapi
        .detectSingleFace(image, tinyOptions)
        .withFaceLandmarks()
        .withFaceDescriptor();

      if (detection) {
        console.log(`[FaceAPI] ${name} face found with TinyFaceDetector (Score: ${detection.detection.score})`);
        return detection;
      }

      console.log(`[FaceAPI] No face found in ${name} with Tiny. Trying SSD Mobilenet (slower but more accurate)...`);
      
      // Fallback to SSD Mobilenet (accurate)
      // Lower confidence threshold to handle difficult lighting/angles
      const ssdOptions = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.3 });
      detection = await faceapi
        .detectSingleFace(image, ssdOptions)
        .withFaceLandmarks()
        .withFaceDescriptor();
      
      if (detection) {
        console.log(`[FaceAPI] ${name} face found with SSD Mobilenet (Score: ${detection.detection.score})`);
      } else {
        console.log(`[FaceAPI] No face found in ${name} with SSD Mobilenet either.`);
      }
      
      return detection;
    };

    const sourceDetection = await detectFace(sourceImage, 'source');
    const targetDetection = await detectFace(targetImage, 'target');

    if (!sourceDetection) {
      console.log('[FaceAPI] No face detected in source (profile) image');
      return false;
    }

    if (!targetDetection) {
      console.log('[FaceAPI] No face detected in target (selfie) image');
      return false;
    }

    // Calculate Euclidean distance
    // Lower distance means more similar
    // Typically < 0.6 is a match
    const distance = faceapi.euclideanDistance(
      sourceDetection.descriptor,
      targetDetection.descriptor
    );

    console.log(`[FaceAPI] Distance calculated: ${distance}`);

    // Threshold: 0.6 is standard, but can be too strict for cross-camera (webcam vs phone upload)
    // Relaxing slightly to 0.65 to reduce false rejections while maintaining security
    return distance < 0.65;

  } catch (error) {
    console.error('Face comparison error:', error);
    return false;
  }
};

module.exports = { compareFaces };
