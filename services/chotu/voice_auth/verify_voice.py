from pathlib import Path
import numpy as np
import soundfile as sf
import torch
import torch.nn.functional as F

from scipy.signal import resample_poly
from math import gcd

from speechbrain.inference.speaker import SpeakerRecognition
from speechbrain.utils.fetching import LocalStrategy


ROOT = Path(__file__).resolve().parent.parent

PROFILE_PATH = ROOT / "voice_auth" / "voice_profiles" / "owner_profile.pt"

MODEL_DIR = ROOT / "pretrained_models" / "spkrec-ecapa-voxceleb"

TEST_DIR = ROOT / "voice_auth" / "test_samples"

TARGET_SAMPLE_RATE = 16000


def load_audio(audio_path):

    audio_path = Path(audio_path).resolve()

    if not audio_path.is_file():
        raise FileNotFoundError(f"File not found: {audio_path}")

    audio, sample_rate = sf.read(
        str(audio_path),
        dtype="float32",
        always_2d=True
    )

    # Convert stereo to mono
    audio = np.mean(audio, axis=1)

    # Resample to 16 kHz
    if sample_rate != TARGET_SAMPLE_RATE:

        common = gcd(sample_rate, TARGET_SAMPLE_RATE)

        audio = resample_poly(
            audio,
            TARGET_SAMPLE_RATE // common,
            sample_rate // common
        )

    waveform = torch.tensor(audio, dtype=torch.float32)

    return waveform.unsqueeze(0)


def get_embedding(model, audio_path):

    waveform = load_audio(audio_path)

    with torch.no_grad():
        embedding = model.encode_batch(waveform)

    embedding = embedding.squeeze().cpu()

    return F.normalize(embedding, p=2, dim=0)


def main():

    print("\n====================================")
    print("   CHOTU VOICE AUTHENTICATION")
    print("====================================")

    owner_files = sorted(TEST_DIR.glob("owner_test*.wav"))
    other_files = sorted(TEST_DIR.glob("other_test*.wav"))

    if not owner_files or not other_files:
        print("\nError: Could not find both owner and other-person recordings.")
        return

    print(f"\nOwner recordings found: {len(owner_files)}")
    print(f"Other-person recordings found: {len(other_files)}")

    print("\nLoading ECAPA-TDNN model...")

    model = SpeakerRecognition.from_hparams(
        source="speechbrain/spkrec-ecapa-voxceleb",
        savedir=str(MODEL_DIR),
        run_opts={"device": "cpu"},
        local_strategy=LocalStrategy.COPY
    )

    print("Model loaded successfully!")

    print("\nLoading owner voice profile...")

    profile = torch.load(
        PROFILE_PATH,
        map_location="cpu",
        weights_only=True
    )

    owner_embedding = F.normalize(
        profile["owner_embedding"].squeeze(),
        p=2,
        dim=0
    )

    print("Owner profile loaded successfully!")

    results = {
        "OWNER": [],
        "OTHER": []
    }

    test_groups = [
        ("OWNER", owner_files),
        ("OTHER", other_files)
    ]

    for category, files in test_groups:

        print(f"\n========== {category} RECORDINGS ==========")

        for audio_path in files:

            print(f"\nTesting: {audio_path.name}")

            test_embedding = get_embedding(model, audio_path)

            score = F.cosine_similarity(
                owner_embedding.unsqueeze(0),
                test_embedding.unsqueeze(0)
            ).item()

            results[category].append(score)

            print(f"Similarity Score: {score:.4f}")

    print("\n====================================")
    print("          SUMMARY")
    print("====================================")

    for category, scores in results.items():

        print(f"\n{category}:")

        for index, score in enumerate(scores, start=1):
            print(f"Recording {index}: {score:.4f}")

        print(f"Average: {np.mean(scores):.4f}")
        print(f"Minimum: {np.min(scores):.4f}")
        print(f"Maximum: {np.max(scores):.4f}")

    print("\n====================================")
    print("   CALIBRATION TEST COMPLETED")
    print("====================================")

    print("\nNo authentication threshold has been applied yet.")


if __name__ == "__main__":
    main()