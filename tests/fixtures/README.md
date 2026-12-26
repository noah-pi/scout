sealed-photo.jpg, altered-photo.jpg and attacked-manifest.jpg are from Source Kit
(https://github.com/noah-pi/sourcekit-open/tree/main/samples), Apache-2.0.
Expected verdicts: sealed = intact, altered = content modified (assertion.dataHash.mismatch),
attacked = signature invalid (assertion.hashedURI.mismatch).

sealed-manifest.c2pa is the manifest store taken out of sealed-photo.jpg, as a
credentials lookup would return it.
ai-picture.jpg and ai-clip.mp4 are test patterns signed with a throwaway
certificate ("Scout Test Signer") as made by AI (trainedAlgorithmicMedia).

trustmark/found.onnx and nothing.onnx stand in for Adobe's 47 MB watermark
readers: same input and output shapes, constant answers. found.onnx gives the
100 bits of a version-2 message with two flipped, made with Adobe's reference
encoder (adobe/trustmark, MIT). They prove the plumbing, not detection.
