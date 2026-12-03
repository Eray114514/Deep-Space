"""Reproduce the checked-in WGSL with slangc v2026.23.1 and SDK v2.3.0.

Run from repository root: py tools/fsr/port-shaders.py <SDK checkout> <slangc>.
Only a temporary copy of the shader headers is adapted.
"""
import argparse
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

PIN = "60f4ea81909200d8542eca14dccb2628b763a9a3"
OUTPUT = Path("src/webgpu/post/fsr")
PASSES = ["prepare_inputs", "luma_pyramid", "luma_tail", "shading_change_pyramid",
          "shading_change", "prepare_reactivity", "luma_instability", "accumulate", "rcas"]
FORMATS = {
    "dilated_motion_vectors": "rgba16float", "dilated_depth": "r32float",
    "farthest_depth": "rgba16float", "current_luma": "rgba16float",
    "farthest_depth_mip1": "rgba16float", "spd_mip5": "rgba16float",
    "shading_change": "rgba8unorm", "accumulation": "rgba8unorm",
    "new_locks": "rgba8unorm", "dilated_reactive_masks": "rgba8unorm",
    "luma_history": "rgba16float", "internal_upscaled_color": "rgba16float",
    "upscaled_output": "rgba16float", "luma_instability": "rgba16float",
    "frame_info": "rgba32float", **{f"spd_mip{i}": "rgba16float" for i in range(3)},
}


def adapt(gpu):
    callbacks = gpu / "fsr3upscaler/ffx_fsr3upscaler_callbacks_hlsl.h"
    s = callbacks.read_text().replace("Texture2D<unorm ", "Texture2D<")
    # Texture format supplies normalized conversion. WebGPU has buffer atomics only.
    s = s.replace("RWTexture2D<FfxUInt32> rw_reconstructed", "RWStructuredBuffer<uint> rw_reconstructed")
    # Slang does not lower HLSL InterlockedMax to WGSL. Preserve the operands
    # here, then change this single store to atomicMax in the WGSL below.
    s = s.replace("InterlockedMax(rw_reconstructed_previous_nearest_depth[iPxSample], uDepth);",
                  "rw_reconstructed_previous_nearest_depth[iPxSample] = uDepth;")
    s = s.replace("Texture2D<FfxUInt32> r_reconstructed", "StructuredBuffer<uint> r_reconstructed")
    s = s.replace("return asfloat(r_reconstructed_previous_nearest_depth[iPxPos]);",
                  "return all(iPxPos < uint2(RenderSize())) ? asfloat(r_reconstructed_previous_nearest_depth[iPxPos.y * RenderSize().x + iPxPos.x]) : 0;")
    s = s.replace("FfxUInt32 uDepth = asuint(fDepth);",
                  "if (any(iPxSample >= uint2(RenderSize()))) return;\n    FfxUInt32 uDepth = asuint(fDepth);")
    s = s.replace("rw_reconstructed_previous_nearest_depth[iPxSample]",
                  "rw_reconstructed_previous_nearest_depth[iPxSample.y * RenderSize().x + iPxSample.x]")
    # Separate sampled views from writable UAVs. Clear locks before prepare reactivity.
    s = s.replace("return rw_new_locks[iPxPos];", "return r_new_locks[iPxPos];")
    s = s.replace("FfxFloat32x4 LoadFrameInfo()", "Texture2D<float4> previousFrameInfo;\nFfxFloat32x4 LoadFrameInfo()")
    s = s.replace("return rw_frame_info[", "return previousFrameInfo[")
    s = s.replace("FfxFloat32x2 RWLoadPyramid(", "Texture2D<float2> lumaTiles;\nFfxFloat32x2 RWLoadPyramid(")
    start = s.index("#define LOAD(idx)")
    s = s[:start] + "return lumaTiles[iPxPos];\n" + s[s.index("}", s.index("#undef LOAD", start)):]
    # Only three shading mips have consumers. Luminance uses tile mip 5.
    start = s.index("    STORE(0);")
    s = s[:start] + "#ifdef LUMA_SPD\n    STORE(5);\n#else\n    STORE(0); STORE(1); STORE(2);\n#endif\n" + s[s.index("#undef STORE", start):]
    callbacks.write_text(s)
    acc = gpu / "fsr3upscaler/ffx_fsr3upscaler_accumulate.h"
    acc.write_text(acc.read_text().replace("StoreNewLocks(iPxHrPos, 0);", ""))
    # Tail only visits mip 6 and above. Eliminate dead output bindings to
    # avoid binding a WebGPU texture for both reading and writing in one pass.
    luma = gpu / "fsr3upscaler/ffx_fsr3upscaler_luma_pyramid.h"
    s = luma.read_text().replace("    if (index == 5)", "#ifndef SPD_TAIL\n    if (index == 5)")
    luma.write_text(s.replace("    if (index == MipCount()", "#endif\n    if (index == MipCount()"))
    # WebGPU has no inter-workgroup device-scope barrier. The last workgroup
    # becomes a separate dispatch; LDS reductions and tile addressing stay AMD's.
    spd = gpu / "spd/ffx_spd.h"
    s = spd.read_text()
    start = s.index("    SpdDownsampleMips_0_1(x,")
    cut = s.index("    if (mips <= 6)", start)
    end = s.index("    SpdDownsampleMips_6_7(x,", cut)
    stop = s.index("\n}", end)
    spd.write_text(s[:start] + "#ifndef SPD_TAIL\n" + s[start:cut] + "#else\n" +
                   s[end:stop] + "\n#endif" + s[stop:])


def generate(sdk, compiler):
    assert subprocess.check_output(["git", "-C", sdk, "rev-parse", "HEAD"], text=True).strip() == PIN
    OUTPUT.mkdir(parents=True, exist_ok=True)
    kit = sdk / "Kits/FidelityFX"
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        fsr = root / "upscalers/fsr3"
        gpu = fsr / "include/gpu"
        shutil.copytree(kit / "api/internal/gpu", root / "api/internal/gpu")
        shutil.copytree(kit / "upscalers/fsr3/include/gpu", gpu)
        adapt(gpu)
        manifest = {}
        for name in PASSES:
            source = "luma_pyramid" if name == "luma_tail" else name
            shader = kit / f"upscalers/fsr3/internal/shaders/ffx_fsr3upscaler_{source}_pass.hlsl"
            license = shader.read_text().split("\n\n")[0]
            options = ["FFX_GPU=1", "FFX_HLSL=1", "FFX_HALF=0", "FFX_HLSL_SM=60",
                       "FFX_SPD_NO_WAVE_OPERATIONS=1", "FFX_FSR3UPSCALER_OPTION_HDR_COLOR_INPUT=1",
                       "FFX_FSR3UPSCALER_OPTION_INVERTED_DEPTH=1",
                       "FFX_FSR3UPSCALER_OPTION_LOW_RESOLUTION_MOTION_VECTORS=1"]
            if source == "luma_pyramid":
                options.append("LUMA_SPD=1")
            if name == "luma_tail":
                options.append("SPD_TAIL=1")
            if name == "accumulate":
                options.append("FSR3UPSCALER_BIND_SRV_NEW_LOCKS=15")
            # Leave write-side definition untouched for PrepareReactivity.
            patched = (gpu / "fsr3upscaler/ffx_fsr3upscaler_callbacks_hlsl.h")
            orig = patched.read_text()
            if name != "accumulate":
                patched.write_text(orig.replace("return r_new_locks[iPxPos];\n}\n\nvoid StoreNewLocks",
                                                "return 0;\n}\n\nvoid StoreNewLocks"))
            out = root / "kernel.wgsl"
            cmd = [compiler, shader, "-entry", "CS", "-stage", "compute", "-target", "wgsl",
                   "-I", gpu, *["-D" + opt for opt in options], "-o", out]
            result = subprocess.run(cmd, capture_output=True, text=True)
            if result.returncode:
                raise RuntimeError(f"{name}: {result.stderr}")
            patched.write_text(orig)
            # DX has separate t/u/b/s registers. Assign dense WebGPU bindings
            # after dead-code elimination, preserving Slang's reflected names.
            slots = []
            def binding(match):
                symbol = match[2]
                slots.append(symbol)
                return f"@group(0) @binding({len(slots)-1}) var{match[1] or ''} {symbol}_0"
            code = re.sub(r"@binding\(\d+\) @group\(0\) var(<[^>]+>)? (\w+)_0",
                          binding, out.read_text())
            def format_storage(match):
                return f"rw_{match[1]}_0 : texture_storage_2d<{FORMATS[match[1]]}, write>"
            code = re.sub(r"rw_(\w+)_0 : texture_storage_2d<\w+, read_write>", format_storage, code)
            if name == "prepare_reactivity":
                # Match the signed DX12 shader's f32 lock scatter at a texel boundary.
                # Rounding (position/render)*display can select an adjacent row.
                original = "/ vec2<f32>(RenderSize_0()) * vec2<f32>(UpscaleSize_0())"
                assert code.count(original) == 1
                code = code.replace(original, "* vec2<f32>(UpscaleSize_0()) * (1.0 / vec2<f32>(RenderSize_0()))")
            if name == "prepare_inputs":
                code = re.sub(r"(rw_reconstructed_previous_nearest_depth_0 : array<)u32", r"\1atomic<u32>", code)
                code, count = re.subn(r"(rw_reconstructed_previous_nearest_depth_0\[.*?\]) = (.*?);",
                                      r"atomicMax(&\1, \2);", code)
                assert count == 1
            if name == "accumulate":
                # The SDK builds Accumulate and AccumulateSharpen separately.
                # One WGSL module with a pipeline override represents both.
                code, count = re.subn(r"^    (StoreUpscaledOutput_0\(.*?;)$",
                                      r"    if (!applySharpening) { \1 }", code, flags=re.MULTILINE)
                assert count == 1
                code = "override applySharpening: bool = false;\n\n" + code
            file = name.replace("_", "-")
            manifest[file] = slots
            header = (f"// Port of {shader.name} ({PIN[:7]}), Slang WGSL backend.\n"
                      "// See tools/fsr/port-shaders.py for the annotated WebGPU adaptations.\n")
            (OUTPUT / (file + ".wgsl")).write_text(license + "\n\n" + header + code, encoding="utf-8")
        (OUTPUT / "bindings.js").write_text("// Generated by tools/fsr/port-shaders.py.\nexport const bindings = " +
            json.dumps(manifest, indent=2).replace('"', "'") + ";\n", encoding="utf-8")
        (OUTPUT / "LICENSE-FSR.txt").write_text("\n".join(l.removeprefix("//").lstrip() for l in license.splitlines()) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sdk", type=Path)
    parser.add_argument("compiler", type=Path)
    args = parser.parse_args()
    generate(args.sdk.resolve(), args.compiler.resolve())

