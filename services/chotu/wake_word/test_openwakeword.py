import openwakeword

from openwakeword.model import Model

print("Downloading openWakeWord models...")

openwakeword.utils.download_models()

print("\nLoading pretrained wake-word models...")

model = Model()

print("\nAvailable models:")

for name in model.models.keys():
    print("-", name)

print("\nOpenWakeWord is ready!")