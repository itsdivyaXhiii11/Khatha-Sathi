from pathlib import Path
import torch
import torch.nn.functional as F
import soundfile as sf
import torchaudio

from speechbrain.inference.speaker import SpeakerRecognition
from speechbrain.utils.fetching import LocalStrategy

# --------------------------------------------------
# PROJECT PATHS
# --------------------------------------------------

PROJECT_ROOT = Path(__file__).resolve().parent.parent

RECORDINGS_DIR = PROJECT_ROOT / "voice_auth" / "recordings"
PROFILE_DIR = PROJECT_ROOT / "voice_auth" / "voice_profiles"
PROFILE_PATH = PROFILE_DIR / "owner_profile.pt"

MODEL_DIR = PROJECT_ROOT / "pretrained_models" / "spkrec-ecapa-voxceleb"

TARGET_SAMPLE_RATE = 16000


# --------------------------------------------------
# LOAD AND PREPARE AUDIO
# --------------------------------------------------

def load_and_prepare_audio(audio_file):

    audio, sample_rate = sf.read(
        str(audio_file),
        dtype="float32"
    )

    # Convert stereo audio to mono
    if audio.ndim == 2:
        audio = audio.mean(axis=1)

    waveform = torch.tensor(audio, dtype=torch.float32)

    # Resample audio to 16 kHz if required
    if sample_rate != TARGET_SAMPLE_RATE:
        waveform = torchaudio.functional.resample(
            waveform,
            orig_freq=sample_rate,
            new_freq=TARGET_SAMPLE_RATE
        )

    # Add batch dimension
    waveform = waveform.unsqueeze(0)

    return waveform


# --------------------------------------------------
# VOICE ENROLMENT
# --------------------------------------------------

def main():

    print("\n================================")
    print("       CHOTU VOICE ENROLMENT")
    print("================================")

    # Check recordings folder
    if not RECORDINGS_DIR.exists():
        print("ERROR: Recordings folder not found!")
        print(RECORDINGS_DIR)
        return

    recordings = sorted(RECORDINGS_DIR.glob("*.wav"))

    if len(recordings) < 3:
        print("ERROR: At least 3 WAV recordings are required.")
        return

    print(f"\nFound {len(recordings)} recordings.")

    print("\nLoading ECAPA-TDNN model...")

    verification = SpeakerRecognition.from_hparams(
        source="speechbrain/spkrec-ecapa-voxceleb",
        savedir=str(MODEL_DIR),
        run_opts={"device": "cpu"},
        local_strategy=LocalStrategy.COPY
    )

    embeddings = []

    print("\nGenerating voice embeddings...\n")

    for audio_file in recordings:

        print(f"Processing: {audio_file.name}")

        try:

            waveform = load_and_prepare_audio(audio_file)

            with torch.no_grad():
                embedding = verification.encode_batch(waveform)

            embedding = embedding.squeeze().cpu()

            embedding = F.normalize(
                embedding,
                p=2,
                dim=0
            )

            embeddings.append(embedding)

        except Exception as error:

            print(f"\nERROR processing {audio_file.name}")
            print(error)
            return

    # --------------------------------------------------
    # CREATE OWNER VOICE PROFILE
    # --------------------------------------------------

    print("\nCombining voice embeddings...")

    average_embedding = torch.stack(embeddings).mean(dim=0)

    average_embedding = F.normalize(
        average_embedding,
        p=2,
        dim=0
    )

    PROFILE_DIR.mkdir(parents=True, exist_ok=True)

    torch.save(
        {
            "owner_embedding": average_embedding,
            "recordings_used": len(recordings),
            "sample_rate": TARGET_SAMPLE_RATE
        },
        str(PROFILE_PATH)
    )

    # --------------------------------------------------
    # SUCCESS
    # --------------------------------------------------

    print("\n================================")
    print("   VOICE ENROLMENT SUCCESSFUL!")
    print("================================")

    print(f"Recordings processed: {len(recordings)}")
    print(f"Embedding dimensions: {average_embedding.shape}")
    print(f"Profile saved at: {PROFILE_PATH}")

    print("\nChotu has successfully enrolled your voice!")


if __name__ == "__main__":
    main()
