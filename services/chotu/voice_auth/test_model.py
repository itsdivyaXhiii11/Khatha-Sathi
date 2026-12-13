from speechbrain.inference.speaker import SpeakerRecognition
from speechbrain.utils.fetching import LocalStrategy

print("Loading ECAPA-TDNN model...")

verification = SpeakerRecognition.from_hparams(
    source="speechbrain/spkrec-ecapa-voxceleb",
    savedir="pretrained_models/spkrec-ecapa-voxceleb",
    run_opts={"device": "cpu"},
    local_strategy=LocalStrategy.COPY
)

print("ECAPA-TDNN loaded successfully!")
print("Chotu Voice Authentication model is ready.")