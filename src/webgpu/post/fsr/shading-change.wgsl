// This file is part of the FidelityFX SDK.
//
// Copyright (C) 2026 Advanced Micro Devices, Inc.
// 
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files(the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and /or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions :
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.

// Port of ffx_fsr3upscaler_shading_change_pass.hlsl (60f4ea8), Slang WGSL backend.
// See tools/fsr/port-shaders.py for the annotated WebGPU adaptations.
struct SLANG_ParameterGroup_cbFSR3Upscaler_std140_0
{
    @align(16) iRenderSize_0 : vec2<i32>,
    @align(8) iPreviousFrameRenderSize_0 : vec2<i32>,
    @align(16) iUpscaleSize_0 : vec2<i32>,
    @align(8) iPreviousFrameUpscaleSize_0 : vec2<i32>,
    @align(16) iMaxRenderSize_0 : vec2<i32>,
    @align(8) iMaxUpscaleSize_0 : vec2<i32>,
    @align(16) fDeviceToViewDepth_0 : vec4<f32>,
    @align(16) fJitter_0 : vec2<f32>,
    @align(8) fPreviousFrameJitter_0 : vec2<f32>,
    @align(16) fMotionVectorScale_0 : vec2<f32>,
    @align(8) fDownscaleFactor_0 : vec2<f32>,
    @align(16) fMotionVectorJitterCancellation_0 : vec2<f32>,
    @align(8) fTanHalfFOV_0 : f32,
    @align(4) fJitterSequenceLength_0 : f32,
    @align(16) fDeltaTime_0 : f32,
    @align(4) fDeltaPreExposure_0 : f32,
    @align(8) fViewSpaceToMetersFactor_0 : f32,
    @align(4) fFrameIndex_0 : f32,
    @align(16) fVelocityFactor_0 : f32,
    @align(4) fReactivenessScale_0 : f32,
    @align(8) fShadingChangeScale_0 : f32,
    @align(4) fAccumulationAddedPerFrame_0 : f32,
    @align(16) fMinDisocclusionAccumulation_0 : f32,
};

@group(0) @binding(0) var<uniform> cbFSR3Upscaler_0 : SLANG_ParameterGroup_cbFSR3Upscaler_std140_0;
@group(0) @binding(1) var r_spd_mips_0 : texture_2d<f32>;

@group(0) @binding(2) var s_LinearClamp_0 : sampler;

@group(0) @binding(3) var rw_shading_change_0 : texture_storage_2d<rgba8unorm, write>;

fn RenderSize_0() -> vec2<i32>
{
    return cbFSR3Upscaler_0.iRenderSize_0;
}

fn ShadingChangeRenderSize_0() -> vec2<i32>
{
    return vec2<i32>(vec2<f32>(RenderSize_0()) * vec2<f32>(0.5f));
}

fn IsOnScreen_0( pos_0 : vec2<i32>,  size_0 : vec2<i32>) -> bool
{
    return (all(((vec2<u32>(pos_0) < vec2<u32>(size_0)))));
}

fn Jitter_0() -> vec2<f32>
{
    return cbFSR3Upscaler_0.fJitter_0;
}

fn GetSPDMipDimensions_0( uMipLevel_0 : u32) -> vec2<i32>
{
    var uWidth_0 : u32;
    var uHeight_0 : u32;
    var uLevels_0 : u32;
    {var dim = textureDimensions((r_spd_mips_0), (uMipLevel_0));((uWidth_0)) = dim.x;((uHeight_0)) = dim.y;((uLevels_0)) = textureNumLevels((r_spd_mips_0));};
    return vec2<i32>(i32(uWidth_0), i32(uHeight_0));
}

fn ffxMin_0( x_0 : vec2<f32>,  y_0 : vec2<f32>) -> vec2<f32>
{
    return min(x_0, y_0);
}

fn ffxMax_0( x_1 : vec2<f32>,  y_1 : vec2<f32>) -> vec2<f32>
{
    return max(x_1, y_1);
}

fn ClampUv_0( fUv_0 : vec2<f32>,  iTextureSize_0 : vec2<i32>,  iResourceSize_0 : vec2<i32>) -> vec2<f32>
{
    var _S1 : vec2<f32> = vec2<f32>(iTextureSize_0);
    const _S2 : vec2<f32> = vec2<f32>(0.5f, 0.5f);
    return ffxMax_0(_S2, ffxMin_0(fUv_0 * _S1, _S1 - _S2)) / vec2<f32>(iResourceSize_0);
}

fn SampleSPDMipLevel_0( fUV_0 : vec2<f32>,  mipLevel_0 : u32) -> vec2<f32>
{
    return (textureSampleLevel((r_spd_mips_0), (s_LinearClamp_0), (fUV_0), (f32(mipLevel_0))).xy);
}

struct ShadingChangeLumaInfo_0
{
     fSamples_0 : array<f32, i32(3)>,
};

fn ComputeShadingChangeLuma_0( iPxPos_0 : vec2<i32>,  fUv_1 : vec2<f32>,  iCurrentSize_0 : vec2<i32>) -> ShadingChangeLumaInfo_0
{
    var info_0 : ShadingChangeLumaInfo_0;
    var _S3 : vec2<f32> = ClampUv_0(fUv_1, ShadingChangeRenderSize_0(), GetSPDMipDimensions_0(u32(0)));
    var iMipLevel_0 : i32 = i32(0);
    loop
    {
        if((iMipLevel_0 < i32(3)))
        {
        }
        else
        {
            break;
        }
        var fSample_0 : vec2<f32> = SampleSPDMipLevel_0(_S3, u32(iMipLevel_0));
        info_0.fSamples_0[iMipLevel_0] = abs(fSample_0.x * fSample_0.y);
        iMipLevel_0 = iMipLevel_0 + i32(1);
    }
    return info_0;
}

fn ffxMax_1( x_2 : f32,  y_2 : f32) -> f32
{
    return max(x_2, y_2);
}

fn ffxSaturate_0( x_3 : f32) -> f32
{
    return saturate(x_3);
}

fn StoreShadingChange_0( iPxPos_1 : vec2<u32>,  fShadingChange_0 : f32)
{
    textureStore((rw_shading_change_0), (iPxPos_1), vec4<f32>((fShadingChange_0), 0, 0, 1));
    return;
}

fn ShadingChange_0( iPxPos_2 : vec2<i32>)
{
    var _S4 : vec2<i32> = ShadingChangeRenderSize_0();
    if(IsOnScreen_0(iPxPos_2, _S4))
    {
        var _S5 : ShadingChangeLumaInfo_0 = ComputeShadingChangeLuma_0(iPxPos_2, (vec2<f32>(iPxPos_2) + vec2<f32>(0.5f)) / vec2<f32>(_S4) + Jitter_0() / vec2<f32>(RenderSize_0()), _S4);
        var fShadingChange_1 : f32 = 0.0f;
        var iMipLevel_1 : i32 = i32(0);
        loop
        {
            if((iMipLevel_1 < i32(3)))
            {
            }
            else
            {
                break;
            }
            var _S6 : i32 = iMipLevel_1;
            if(((_S5.fSamples_0[iMipLevel_1]) > 0.0f))
            {
                fShadingChange_1 = ffxMax_1(fShadingChange_1, _S5.fSamples_0[_S6]);
            }
            iMipLevel_1 = iMipLevel_1 + i32(1);
        }
        StoreShadingChange_0(vec2<u32>(iPxPos_2), ffxSaturate_0(fShadingChange_1));
    }
    return;
}

@compute
@workgroup_size(8, 8, 1)
fn CS(@builtin(global_invocation_id) iDispatchThreadId_0 : vec3<u32>)
{
    ShadingChange_0(vec2<i32>(iDispatchThreadId_0.xy));
    return;
}

