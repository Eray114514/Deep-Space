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

// Port of ffx_fsr3upscaler_accumulate_pass.hlsl (60f4ea8), Slang WGSL backend.
// See tools/fsr/port-shaders.py for the annotated WebGPU adaptations.
override applySharpening: bool = false;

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
@group(0) @binding(1) var r_dilated_motion_vectors_0 : texture_2d<f32>;

@group(0) @binding(2) var r_luma_instability_0 : texture_2d<f32>;

@group(0) @binding(3) var s_LinearClamp_0 : sampler;

@group(0) @binding(4) var r_farthest_depth_mip1_0 : texture_2d<f32>;

@group(0) @binding(5) var r_dilated_reactive_masks_0 : texture_2d<f32>;

@group(0) @binding(6) var r_internal_upscaled_color_0 : texture_2d<f32>;

@group(0) @binding(7) var r_input_exposure_0 : texture_2d<f32>;

@group(0) @binding(8) var r_new_locks_0 : texture_2d<f32>;

@group(0) @binding(9) var r_input_color_jittered_0 : texture_2d<f32>;

@group(0) @binding(10) var rw_internal_upscaled_color_0 : texture_storage_2d<rgba16float, write>;

@group(0) @binding(11) var rw_upscaled_output_0 : texture_storage_2d<rgba16float, write>;

fn UpscaleSize_0() -> vec2<i32>
{
    return cbFSR3Upscaler_0.iUpscaleSize_0;
}

fn Jitter_0() -> vec2<f32>
{
    return cbFSR3Upscaler_0.fJitter_0;
}

fn RenderSize_0() -> vec2<i32>
{
    return cbFSR3Upscaler_0.iRenderSize_0;
}

fn MaxRenderSize_0() -> vec2<i32>
{
    return cbFSR3Upscaler_0.iMaxRenderSize_0;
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

fn LoadDilatedMotionVector_0( iPxInput_0 : vec2<u32>) -> vec2<f32>
{
    var _S3 : vec3<i32> = vec3<i32>(vec3<u32>(iPxInput_0, u32(0)));
    return (textureLoad((r_dilated_motion_vectors_0), ((_S3)).xy, ((_S3)).z).xy);
}

fn GetMotionVector_0( iPxHrPos_0 : vec2<i32>,  fHrUv_0 : vec2<f32>) -> vec2<f32>
{
    return LoadDilatedMotionVector_0(vec2<u32>(vec2<i32>(fHrUv_0 * vec2<f32>(RenderSize_0()))));
}

fn Get4KVelocity_0( fMotionVector_0 : vec2<f32>) -> f32
{
    return length(fMotionVector_0 * vec2<f32>(3840.0f, 2160.0f));
}

fn IsUvInside_0( fUv_1 : vec2<f32>) -> bool
{
    var _S4 : f32 = fUv_1.x;
    var _S5 : bool;
    if((_S4 >= 0.0f))
    {
        _S5 = (_S4 <= 1.0f);
    }
    else
    {
        _S5 = false;
    }
    if(_S5)
    {
        var _S6 : f32 = fUv_1.y;
        if((_S6 >= 0.0f))
        {
            _S5 = (_S6 <= 1.0f);
        }
        else
        {
            _S5 = false;
        }
    }
    else
    {
        _S5 = false;
    }
    return _S5;
}

struct AccumulationPassCommonParams_0
{
     iPxHrPos_1 : vec2<i32>,
     fHrUv_1 : vec2<f32>,
     fLrUvJittered_0 : vec2<f32>,
     fLrUv_HwSampler_0 : vec2<f32>,
     fMotionVector_1 : vec2<f32>,
     fReprojectedHrUv_0 : vec2<f32>,
     f4KVelocity_0 : f32,
     fDisocclusion_0 : f32,
     fReactiveMask_0 : f32,
     fShadingChange_0 : f32,
     fAccumulation_0 : f32,
     fLumaInstabilityFactor_0 : f32,
     fFarthestDepthInMeters_0 : f32,
     bIsExistingSample_0 : bool,
     bIsNewSample_0 : bool,
};

fn ComputeReprojectedUVs_0( params_0 : ptr<function, AccumulationPassCommonParams_0>)
{
    var _S7 : vec2<f32> = (*params_0).fHrUv_1 + (*params_0).fMotionVector_1;
    (*params_0).fReprojectedHrUv_0 = _S7;
    (*params_0).bIsExistingSample_0 = IsUvInside_0(_S7);
    return;
}

fn SampleLumaInstability_0( uv_0 : vec2<f32>) -> f32
{
    return (textureSampleLevel((r_luma_instability_0), (s_LinearClamp_0), (uv_0), (0.0f)).x);
}

fn GetFarthestDepthMip1ResourceDimensions_0() -> vec2<i32>
{
    var uWidth_0 : u32;
    var uHeight_0 : u32;
    {var dim = textureDimensions((r_farthest_depth_mip1_0));((uWidth_0)) = dim.x;((uHeight_0)) = dim.y;};
    return vec2<i32>(i32(uWidth_0), i32(uHeight_0));
}

fn SampleFarthestDepthMip1_0( fUV_0 : vec2<f32>) -> f32
{
    return (textureSampleLevel((r_farthest_depth_mip1_0), (s_LinearClamp_0), (fUV_0), (0.0f)).x);
}

fn FrameIndex_0() -> f32
{
    return cbFSR3Upscaler_0.fFrameIndex_0;
}

fn SampleDilatedReactiveMasks_0( fUV_1 : vec2<f32>) -> vec4<f32>
{
    return (textureSampleLevel((r_dilated_reactive_masks_0), (s_LinearClamp_0), (fUV_1), (0.0f)));
}

fn ffxSaturate_0( x_2 : f32) -> f32
{
    return saturate(x_2);
}

struct RectificationBox_0
{
     boxCenter_0 : vec3<f32>,
     boxVec_0 : vec3<f32>,
     aabbMin_0 : vec3<f32>,
     aabbMax_0 : vec3<f32>,
     fBoxCenterWeight_0 : f32,
};

struct AccumulationPassData_0
{
     clippingBox_0 : RectificationBox_0,
     fUpsampledColor_0 : vec3<f32>,
     fUpsampledWeight_0 : f32,
     fHistoryColor_0 : vec3<f32>,
     fHistoryWeight_0 : f32,
     fLock_0 : f32,
     fLockContributionThisFrame_0 : f32,
};

fn InitPassData_0( iPxHrPos_2 : vec2<i32>,  params_1 : ptr<function, AccumulationPassCommonParams_0>,  data_0 : ptr<function, AccumulationPassData_0>)
{
    (*params_1).iPxHrPos_1 = iPxHrPos_2;
    var fHrUv_2 : vec2<f32> = (vec2<f32>(iPxHrPos_2) + vec2<f32>(0.5f)) / vec2<f32>(UpscaleSize_0());
    (*params_1).fHrUv_1 = fHrUv_2;
    var _S8 : vec2<i32> = RenderSize_0();
    var _S9 : vec2<f32> = fHrUv_2 + Jitter_0() / vec2<f32>(_S8);
    (*params_1).fLrUvJittered_0 = _S9;
    var _S10 : vec2<i32> = MaxRenderSize_0();
    (*params_1).fLrUv_HwSampler_0 = ClampUv_0(_S9, _S8, _S10);
    var _S11 : vec2<f32> = GetMotionVector_0(iPxHrPos_2, fHrUv_2);
    (*params_1).fMotionVector_1 = _S11;
    (*params_1).f4KVelocity_0 = Get4KVelocity_0(_S11);
    ComputeReprojectedUVs_0(&((*params_1)));
    (*params_1).fLumaInstabilityFactor_0 = SampleLumaInstability_0(ClampUv_0(fHrUv_2, _S8, _S10));
    var _S12 : vec2<f32> = (*params_1).fLrUvJittered_0;
    var _S13 : vec2<i32> = _S8 / vec2<i32>(i32(2));
    (*params_1).fFarthestDepthInMeters_0 = SampleFarthestDepthMip1_0(ClampUv_0(_S12, _S13, GetFarthestDepthMip1ResourceDimensions_0()));
    var _S14 : bool;
    if(((*params_1).bIsExistingSample_0) == false)
    {
        _S14 = true;
    }
    else
    {
        _S14 = 0.0f == (FrameIndex_0());
    }
    (*params_1).bIsNewSample_0 = _S14;
    var fDilatedReactiveMasks_0 : vec4<f32> = SampleDilatedReactiveMasks_0((*params_1).fLrUv_HwSampler_0);
    (*params_1).fReactiveMask_0 = ffxSaturate_0(fDilatedReactiveMasks_0[i32(0)]);
    (*params_1).fDisocclusion_0 = ffxSaturate_0(fDilatedReactiveMasks_0[i32(1)]);
    (*params_1).fShadingChange_0 = ffxSaturate_0(fDilatedReactiveMasks_0[i32(2)]);
    var _S15 : f32 = ffxSaturate_0(fDilatedReactiveMasks_0[i32(3)]);
    (*params_1).fAccumulation_0 = _S15 * f32(((round(_S15 * 100.0f)) > 1.0f));
    const _S16 : vec3<f32> = vec3<f32>(0.0f, 0.0f, 0.0f);
    (*data_0).fUpsampledColor_0 = _S16;
    (*data_0).fHistoryColor_0 = _S16;
    (*data_0).fHistoryWeight_0 = 1.0f;
    (*data_0).fUpsampledWeight_0 = 0.0f;
    (*data_0).fLock_0 = 0.0f;
    (*data_0).fLockContributionThisFrame_0 = 0.0f;
    return;
}

fn PreviousFrameUpscaleSize_0() -> vec2<i32>
{
    return cbFSR3Upscaler_0.iPreviousFrameUpscaleSize_0;
}

fn ffxFract_0( x_3 : vec2<f32>) -> vec2<f32>
{
    return x_3 - floor(x_3);
}

fn ffxMin_1( x_4 : f32,  y_2 : f32) -> f32
{
    return min(x_4, y_2);
}

fn ffxMax_1( x_5 : f32,  y_3 : f32) -> f32
{
    return max(x_5, y_3);
}

fn ffxMin_2( x_6 : i32,  y_4 : i32) -> i32
{
    return min(x_6, y_4);
}

fn ffxMax_2( x_7 : i32,  y_5 : i32) -> i32
{
    return max(x_7, y_5);
}

fn ClampCoord_0( iPxSample_0 : vec2<i32>,  iPxOffset_0 : vec2<i32>,  iTextureSize_1 : vec2<i32>) -> vec2<i32>
{
    var _S17 : vec2<i32> = iPxSample_0 + iPxOffset_0;
    var result_0 : vec2<i32> = _S17;
    result_0[i32(0)] = ffxMax_2(i32(1), ffxMin_2(_S17.x, iTextureSize_1.x - i32(2)));
    result_0[i32(1)] = ffxMax_2(i32(1), ffxMin_2(result_0.y, iTextureSize_1.y - i32(2)));
    return result_0;
}

fn LoadHistory_0( iPxHistory_0 : vec2<u32>) -> vec4<f32>
{
    var _S18 : vec3<i32> = vec3<i32>(vec3<u32>(iPxHistory_0, u32(0)));
    return (textureLoad((r_internal_upscaled_color_0), ((_S18)).xy, ((_S18)).z));
}

fn WrapHistory_0( iPxSample_1 : vec2<i32>) -> vec4<f32>
{
    return LoadHistory_0(vec2<u32>(iPxSample_1));
}

struct FetchedBicubicSamples_0
{
     fColor00_0 : vec4<f32>,
     fColor10_0 : vec4<f32>,
     fColor20_0 : vec4<f32>,
     fColor30_0 : vec4<f32>,
     fColor01_0 : vec4<f32>,
     fColor11_0 : vec4<f32>,
     fColor21_0 : vec4<f32>,
     fColor31_0 : vec4<f32>,
     fColor02_0 : vec4<f32>,
     fColor12_0 : vec4<f32>,
     fColor22_0 : vec4<f32>,
     fColor32_0 : vec4<f32>,
     fColor03_0 : vec4<f32>,
     fColor13_0 : vec4<f32>,
     fColor23_0 : vec4<f32>,
     fColor33_0 : vec4<f32>,
};

fn FetchHistorySamples_0( iPxSample_2 : vec2<i32>,  iTextureSize_2 : vec2<i32>) -> FetchedBicubicSamples_0
{
    var Samples_0 : FetchedBicubicSamples_0;
    Samples_0.fColor00_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(-1), i32(-1)), iTextureSize_2));
    Samples_0.fColor10_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(0), i32(-1)), iTextureSize_2));
    Samples_0.fColor20_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(1), i32(-1)), iTextureSize_2));
    Samples_0.fColor30_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(2), i32(-1)), iTextureSize_2));
    Samples_0.fColor01_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(-1), i32(0)), iTextureSize_2));
    Samples_0.fColor11_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(0), i32(0)), iTextureSize_2));
    Samples_0.fColor21_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(1), i32(0)), iTextureSize_2));
    Samples_0.fColor31_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(2), i32(0)), iTextureSize_2));
    Samples_0.fColor02_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(-1), i32(1)), iTextureSize_2));
    Samples_0.fColor12_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(0), i32(1)), iTextureSize_2));
    Samples_0.fColor22_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(1), i32(1)), iTextureSize_2));
    Samples_0.fColor32_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(2), i32(1)), iTextureSize_2));
    Samples_0.fColor03_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(-1), i32(2)), iTextureSize_2));
    Samples_0.fColor13_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(0), i32(2)), iTextureSize_2));
    Samples_0.fColor23_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(1), i32(2)), iTextureSize_2));
    Samples_0.fColor33_0 = WrapHistory_0(ClampCoord_0(iPxSample_2, vec2<i32>(i32(2), i32(2)), iTextureSize_2));
    return Samples_0;
}

fn Lanczos2NoClamp_0( x_8 : f32) -> f32
{
    var _S19 : f32;
    if(((abs(x_8)) < 6.0999998822808266e-05f))
    {
        _S19 = 1.0f;
    }
    else
    {
        var _S20 : f32 = 3.1415927410125732f * x_8;
        var _S21 : f32 = 1.5707963705062866f * x_8;
        _S19 = sin(_S20) / _S20 * (sin(_S21) / _S21);
    }
    return _S19;
}

fn Lanczos2_0( x_9 : f32) -> f32
{
    return Lanczos2NoClamp_0(ffxMin_1(abs(x_9), 2.0f));
}

fn Lanczos2_1( fColor0_0 : vec4<f32>,  fColor1_0 : vec4<f32>,  fColor2_0 : vec4<f32>,  fColor3_0 : vec4<f32>,  t_0 : f32) -> vec4<f32>
{
    var fWeight0_0 : f32 = Lanczos2_0(-1.0f - t_0);
    var fWeight1_0 : f32 = Lanczos2_0(-0.0f - t_0);
    var fWeight2_0 : f32 = Lanczos2_0(1.0f - t_0);
    var fWeight3_0 : f32 = Lanczos2_0(2.0f - t_0);
    return (vec4<f32>(fWeight0_0) * fColor0_0 + vec4<f32>(fWeight1_0) * fColor1_0 + vec4<f32>(fWeight2_0) * fColor2_0 + vec4<f32>(fWeight3_0) * fColor3_0) / vec4<f32>((fWeight0_0 + fWeight1_0 + fWeight2_0 + fWeight3_0));
}

fn ffxMin_3( x_10 : vec4<f32>,  y_6 : vec4<f32>) -> vec4<f32>
{
    return min(x_10, y_6);
}

fn ffxMax_3( x_11 : vec4<f32>,  y_7 : vec4<f32>) -> vec4<f32>
{
    return max(x_11, y_7);
}

fn Lanczos2_2( Samples_1 : FetchedBicubicSamples_0,  fPxFrac_0 : vec2<f32>) -> vec4<f32>
{
    var _S22 : f32 = fPxFrac_0.x;
    var fColorXY_0 : vec4<f32> = Lanczos2_1(Lanczos2_1(Samples_1.fColor00_0, Samples_1.fColor10_0, Samples_1.fColor20_0, Samples_1.fColor30_0, _S22), Lanczos2_1(Samples_1.fColor01_0, Samples_1.fColor11_0, Samples_1.fColor21_0, Samples_1.fColor31_0, _S22), Lanczos2_1(Samples_1.fColor02_0, Samples_1.fColor12_0, Samples_1.fColor22_0, Samples_1.fColor32_0, _S22), Lanczos2_1(Samples_1.fColor03_0, Samples_1.fColor13_0, Samples_1.fColor23_0, Samples_1.fColor33_0, _S22), fPxFrac_0.y);
    var fDeringingSamples_0 : array<vec4<f32>, i32(4)> = array<vec4<f32>, i32(4)>( Samples_1.fColor11_0, Samples_1.fColor21_0, Samples_1.fColor12_0, Samples_1.fColor22_0 );
    var fDeringingMin_0 : vec4<f32> = Samples_1.fColor11_0;
    var fDeringingMax_0 : vec4<f32> = Samples_1.fColor11_0;
    var iSampleIndex_0 : i32 = i32(1);
    loop
    {
        if((iSampleIndex_0 < i32(4)))
        {
        }
        else
        {
            break;
        }
        var _S23 : vec4<f32> = ffxMin_3(fDeringingMin_0, fDeringingSamples_0[iSampleIndex_0]);
        var _S24 : vec4<f32> = ffxMax_3(fDeringingMax_0, fDeringingSamples_0[iSampleIndex_0]);
        var iSampleIndex_1 : i32 = iSampleIndex_0 + i32(1);
        fDeringingMin_0 = _S23;
        fDeringingMax_0 = _S24;
        iSampleIndex_0 = iSampleIndex_1;
    }
    return clamp(fColorXY_0, fDeringingMin_0, fDeringingMax_0);
}

fn HistorySample_0( fUvSample_0 : vec2<f32>,  iTextureSize_3 : vec2<i32>) -> vec4<f32>
{
    var _S25 : vec2<f32> = fUvSample_0 * vec2<f32>(iTextureSize_3) - vec2<f32>(0.5f, 0.5f);
    var fPxSample_0 : vec2<f32> = _S25;
    var fPxFrac_1 : vec2<f32> = ffxFract_0(_S25);
    fPxSample_0[i32(0)] = ffxMax_1(0.0f, ffxMin_1(f32(iTextureSize_3.x - i32(1)), _S25.x));
    fPxSample_0[i32(1)] = ffxMax_1(0.0f, ffxMin_1(f32(iTextureSize_3.y - i32(1)), fPxSample_0.y));
    return Lanczos2_2(FetchHistorySamples_0(vec2<i32>(floor(fPxSample_0)), iTextureSize_3), fPxFrac_1);
}

fn DeltaPreExposure_0() -> f32
{
    return cbFSR3Upscaler_0.fDeltaPreExposure_0;
}

fn Exposure_0() -> f32
{
    const _S26 : vec3<i32> = vec3<i32>(vec3<u32>(vec2<u32>(u32(0), u32(0)), u32(0)));
    var exposure_0 : f32 = (textureLoad((r_input_exposure_0), ((_S26)).xy, ((_S26)).z).xy).x;
    var exposure_1 : f32;
    if(exposure_0 == 0.0f)
    {
        exposure_1 = 1.0f;
    }
    else
    {
        exposure_1 = exposure_0;
    }
    return exposure_1;
}

fn RGBToYCoCg_0( fRgb_0 : vec3<f32>) -> vec3<f32>
{
    var _S27 : f32 = fRgb_0.x;
    var _S28 : f32 = 0.5f * fRgb_0.y;
    var _S29 : f32 = fRgb_0.z;
    var _S30 : f32 = 0.25f * _S29;
    return vec3<f32>(0.25f * _S27 + _S28 + _S30, 0.5f * _S27 - 0.5f * _S29, -0.25f * _S27 + _S28 - _S30);
}

fn ReprojectHistoryColor_0( params_2 : AccumulationPassCommonParams_0,  data_1 : ptr<function, AccumulationPassData_0>)
{
    var fReprojectedHistory_0 : vec4<f32> = HistorySample_0(params_2.fReprojectedHrUv_0, PreviousFrameUpscaleSize_0());
    (*data_1).fHistoryColor_0 = RGBToYCoCg_0(fReprojectedHistory_0.xyz * vec3<f32>(DeltaPreExposure_0()) * vec3<f32>(Exposure_0()));
    (*data_1).fLock_0 = fReprojectedHistory_0.w;
    return;
}

fn LoadRwNewLocks_0( iPxPos_0 : vec2<u32>) -> f32
{
    var _S31 : vec3<i32> = vec3<i32>(vec3<u32>(iPxPos_0, u32(0)));
    return (textureLoad((r_new_locks_0), ((_S31)).xy, ((_S31)).z).x);
}

fn JitterSequenceLength_0() -> f32
{
    return cbFSR3Upscaler_0.fJitterSequenceLength_0;
}

fn UpdateLockStatus_0( params_3 : AccumulationPassCommonParams_0,  data_2 : ptr<function, AccumulationPassData_0>)
{
    var fLifetimeDecreaseFactor_0 : f32 = ffxMax_1(ffxSaturate_0(params_3.fShadingChange_0), ffxMax_1(params_3.fReactiveMask_0, params_3.fDisocclusion_0));
    var _S32 : f32 = ffxMax_1(0.0f, (*data_2).fLock_0 * f32((params_3.bIsNewSample_0) == false) - fLifetimeDecreaseFactor_0 * 2.0f);
    (*data_2).fLockContributionThisFrame_0 = ffxSaturate_0(ffxSaturate_0(_S32 - 1.0f));
    (*data_2).fLock_0 = ffxMax_1(0.0f, ffxMax_1(0.0f, ffxMin_1(_S32 + LoadRwNewLocks_0(vec2<u32>(params_3.iPxHrPos_1)) * (1.0f - ffxMax_1(params_3.fShadingChange_0 * 0.0f, params_3.fReactiveMask_0)), 2.0f)) - 0.10000000149011612f / JitterSequenceLength_0() * (1.0f - fLifetimeDecreaseFactor_0)) * f32((IsUvInside_0(params_3.fHrUv_1 - params_3.fMotionVector_1)) == true);
    return;
}

fn VelocityFactor_0() -> f32
{
    return cbFSR3Upscaler_0.fVelocityFactor_0;
}

fn ffxLerp_0( x_12 : f32,  y_8 : f32,  t_1 : f32) -> f32
{
    return mix(x_12, y_8, t_1);
}

fn ComputeBaseAccumulationWeight_0( params_4 : AccumulationPassCommonParams_0,  data_3 : ptr<function, AccumulationPassData_0>)
{
    (*data_3).fHistoryWeight_0 = ffxMin_1(params_4.fAccumulation_0, ffxLerp_0(params_4.fAccumulation_0, 0.15000000596046448f, ffxSaturate_0(ffxMax_1(0.0f, params_4.f4KVelocity_0 * VelocityFactor_0() / 0.5f))));
    return;
}

fn DownscaleFactor_0() -> vec2<f32>
{
    return cbFSR3Upscaler_0.fDownscaleFactor_0;
}

fn ClampLoad_0( iPxSample_3 : vec2<i32>,  iPxOffset_1 : vec2<i32>,  iTextureSize_4 : vec2<i32>) -> vec2<i32>
{
    var _S33 : vec2<i32> = iPxSample_3 + iPxOffset_1;
    var result_1 : vec2<i32> = _S33;
    result_1[i32(0)] = ffxMax_2(i32(0), ffxMin_2(_S33.x, iTextureSize_4.x - i32(1)));
    result_1[i32(1)] = ffxMax_2(i32(0), ffxMin_2(result_1.y, iTextureSize_4.y - i32(1)));
    return result_1;
}

fn LoadInputColor_0( iPxPos_1 : vec2<u32>) -> vec3<f32>
{
    var _S34 : vec3<i32> = vec3<i32>(vec3<u32>(iPxPos_1, u32(0)));
    return (textureLoad((r_input_color_jittered_0), ((_S34)).xy, ((_S34)).z)).xyz;
}

fn ffxMax_4( x_13 : vec3<f32>,  y_9 : vec3<f32>) -> vec3<f32>
{
    return max(x_13, y_9);
}

fn LoadPreparedColor_0( iSamplePos_0 : vec2<i32>) -> vec3<f32>
{
    return RGBToYCoCg_0(ffxMax_4(vec3<f32>(0.0f, 0.0f, 0.0f), LoadInputColor_0(vec2<u32>(iSamplePos_0))) * vec3<f32>(Exposure_0()));
}

fn YCoCgToRGB_0( fYCoCg_0 : vec3<f32>) -> vec3<f32>
{
    var _S35 : f32 = fYCoCg_0.x;
    var _S36 : f32 = fYCoCg_0.y;
    var _S37 : f32 = fYCoCg_0.z;
    return vec3<f32>(_S35 + _S36 - _S37, _S35 + _S37, _S35 - _S36 - _S37);
}

fn Tonemap_0( fRgb_1 : vec3<f32>) -> vec3<f32>
{
    return fRgb_1 / vec3<f32>((ffxMax_1(ffxMax_1(0.0f, fRgb_1.x), ffxMax_1(fRgb_1.y, fRgb_1.z)) + 1.0f));
}

fn ComputeMaxKernelWeight_0( params_5 : AccumulationPassCommonParams_0,  data_4 : ptr<function, AccumulationPassData_0>) -> f32
{
    var _S38 : vec2<f32> = vec2<f32>(1.0f);
    return ffxMin_1(1.9900000095367432f, 1.0f + (_S38 / DownscaleFactor_0() - _S38).x);
}

fn IsOnScreen_0( pos_0 : vec2<i32>,  size_0 : vec2<i32>) -> bool
{
    return (all(((vec2<u32>(pos_0) < vec2<u32>(size_0)))));
}

fn Lanczos2ApproxSqNoClamp_0( x2_0 : f32) -> f32
{
    var a_0 : f32 = 0.40000000596046448f * x2_0 - 1.0f;
    var b_0 : f32 = 0.25f * x2_0 - 1.0f;
    return (1.5625f * a_0 * a_0 - 0.5625f) * (b_0 * b_0);
}

fn Lanczos2ApproxSq_0( x2_1 : f32) -> f32
{
    return Lanczos2ApproxSqNoClamp_0(ffxMin_1(x2_1, 4.0f));
}

fn GetUpsampleLanczosWeight_0( fSrcSampleOffset_0 : vec2<f32>,  fKernelWeight_0 : f32) -> f32
{
    var fSrcSampleOffsetBiased_0 : vec2<f32> = fSrcSampleOffset_0 * vec2<f32>(fKernelWeight_0);
    return Lanczos2ApproxSq_0(dot(fSrcSampleOffsetBiased_0, fSrcSampleOffsetBiased_0));
}

fn RectificationBoxAddInitialSample_0( rectificationBox_0 : ptr<function, RectificationBox_0>,  colorSample_0 : vec3<f32>,  fSampleWeight_0 : f32)
{
    (*rectificationBox_0).aabbMin_0 = colorSample_0;
    (*rectificationBox_0).aabbMax_0 = colorSample_0;
    var weightedSample_0 : vec3<f32> = colorSample_0 * vec3<f32>(fSampleWeight_0);
    (*rectificationBox_0).boxCenter_0 = weightedSample_0;
    (*rectificationBox_0).boxVec_0 = colorSample_0 * weightedSample_0;
    (*rectificationBox_0).fBoxCenterWeight_0 = fSampleWeight_0;
    return;
}

fn ffxMin_4( x_14 : vec3<f32>,  y_10 : vec3<f32>) -> vec3<f32>
{
    return min(x_14, y_10);
}

fn RectificationBoxAddSample_0( bInitialSample_0 : bool,  rectificationBox_1 : ptr<function, RectificationBox_0>,  colorSample_1 : vec3<f32>,  fSampleWeight_1 : f32)
{
    if(bInitialSample_0)
    {
        RectificationBoxAddInitialSample_0(&((*rectificationBox_1)), colorSample_1, fSampleWeight_1);
    }
    else
    {
        (*rectificationBox_1).aabbMin_0 = ffxMin_4((*rectificationBox_1).aabbMin_0, colorSample_1);
        (*rectificationBox_1).aabbMax_0 = ffxMax_4((*rectificationBox_1).aabbMax_0, colorSample_1);
        var weightedSample_1 : vec3<f32> = colorSample_1 * vec3<f32>(fSampleWeight_1);
        (*rectificationBox_1).boxCenter_0 = (*rectificationBox_1).boxCenter_0 + weightedSample_1;
        (*rectificationBox_1).boxVec_0 = (*rectificationBox_1).boxVec_0 + colorSample_1 * weightedSample_1;
        (*rectificationBox_1).fBoxCenterWeight_0 = (*rectificationBox_1).fBoxCenterWeight_0 + fSampleWeight_1;
    }
    return;
}

fn RectificationBoxComputeVarianceBoxData_0( rectificationBox_2 : ptr<function, RectificationBox_0>)
{
    var _S39 : f32;
    if(((abs((*rectificationBox_2).fBoxCenterWeight_0)) > 1.17549435082228751e-38f))
    {
        _S39 = (*rectificationBox_2).fBoxCenterWeight_0;
    }
    else
    {
        _S39 = 1.0f;
    }
    (*rectificationBox_2).fBoxCenterWeight_0 = _S39;
    var _S40 : vec3<f32> = (*rectificationBox_2).boxCenter_0 / vec3<f32>(_S39);
    (*rectificationBox_2).boxCenter_0 = _S40;
    (*rectificationBox_2).boxVec_0 = sqrt(abs((*rectificationBox_2).boxVec_0 / vec3<f32>(_S39) - _S40 * _S40));
    return;
}

fn Deringing_0( clippingBox_1 : RectificationBox_0,  fColor_0 : ptr<function, vec3<f32>>)
{
    (*fColor_0) = clamp((*fColor_0), clippingBox_1.aabbMin_0, clippingBox_1.aabbMax_0);
    return;
}

fn InverseTonemap_0( fRgb_2 : vec3<f32>) -> vec3<f32>
{
    return fRgb_2 / vec3<f32>(ffxMax_1(6.0999998822808266e-05f, 1.0f - ffxMax_1(fRgb_2.x, ffxMax_1(fRgb_2.y, fRgb_2.z))));
}

fn ComputeUpsampledColorAndWeight_0( params_6 : AccumulationPassCommonParams_0,  data_5 : ptr<function, AccumulationPassData_0>)
{
    var col_0 : i32;
    var _S41 : i32;
    var _S42 : i32;
    var fSrcOutputPos_0 : vec2<f32> = (vec2<f32>(params_6.iPxHrPos_1) + vec2<f32>(0.5f)) * DownscaleFactor_0();
    var _S43 : vec2<i32> = vec2<i32>(floor(fSrcOutputPos_0));
    var fSrcUnjitteredPos_0 : vec2<f32> = vec2<f32>(_S43) + vec2<f32>(0.5f, 0.5f) - Jitter_0();
    var _S44 : vec2<f32> = fSrcUnjitteredPos_0 - fSrcOutputPos_0;
    var offsetTL_0 : vec2<i32>;
    var _S45 : bool = ((fSrcUnjitteredPos_0.x) > (fSrcOutputPos_0.x));
    var row_0 : i32;
    if(_S45)
    {
        row_0 = i32(-2);
    }
    else
    {
        row_0 = i32(-1);
    }
    offsetTL_0[i32(0)] = row_0;
    var _S46 : bool = ((fSrcUnjitteredPos_0.y) > (fSrcOutputPos_0.y));
    if(_S46)
    {
        row_0 = i32(-2);
    }
    else
    {
        row_0 = i32(-1);
    }
    offsetTL_0[i32(1)] = row_0;
    var _S47 : vec2<f32> = vec2<f32>(offsetTL_0);
    var bIsInitialSample_0 : bool = (params_6.fAccumulation_0) == 0.0f;
    var fSamples_0 : array<vec3<f32>, i32(9)>;
    row_0 = i32(0);
    var iSampleIndex_2 : i32 = i32(0);
    loop
    {
        if((row_0 < i32(3)))
        {
        }
        else
        {
            break;
        }
        col_0 = i32(0);
        loop
        {
            if((col_0 < i32(3)))
            {
            }
            else
            {
                break;
            }
            if(_S45)
            {
                _S41 = i32(3) - col_0;
            }
            else
            {
                _S41 = col_0;
            }
            if(_S46)
            {
                _S42 = i32(3) - row_0;
            }
            else
            {
                _S42 = row_0;
            }
            fSamples_0[iSampleIndex_2] = LoadPreparedColor_0(ClampLoad_0(_S43 + offsetTL_0 + vec2<i32>(_S41, _S42), vec2<i32>(i32(0), i32(0)), RenderSize_0()));
            var iSampleIndex_3 : i32 = iSampleIndex_2 + i32(1);
            col_0 = col_0 + i32(1);
            iSampleIndex_2 = iSampleIndex_3;
        }
        row_0 = row_0 + i32(1);
    }
    if(bIsInitialSample_0)
    {
        iSampleIndex_2 = i32(0);
        loop
        {
            if((iSampleIndex_2 < i32(9)))
            {
            }
            else
            {
                break;
            }
            fSamples_0[iSampleIndex_2] = RGBToYCoCg_0(Tonemap_0(YCoCgToRGB_0(fSamples_0[iSampleIndex_2])));
            iSampleIndex_2 = iSampleIndex_2 + i32(1);
        }
    }
    var fKernelBiasMax_0 : f32 = ComputeMaxKernelWeight_0(params_6, &((*data_5)));
    var _S48 : f32 = ffxLerp_0(ffxMax_1(1.0f, (1.0f + fKernelBiasMax_0) * 0.30000001192092896f), fKernelBiasMax_0, ffxMin_1(1.0f - params_6.fDisocclusion_0 * 0.5f, ffxMin_1(1.0f - params_6.fShadingChange_0, ffxSaturate_0((*data_5).fHistoryWeight_0 * 5.0f))));
    row_0 = i32(0);
    iSampleIndex_2 = i32(0);
    loop
    {
        if((row_0 < i32(3)))
        {
        }
        else
        {
            break;
        }
        col_0 = i32(0);
        loop
        {
            if((col_0 < i32(3)))
            {
            }
            else
            {
                break;
            }
            if(_S45)
            {
                _S41 = i32(3) - col_0;
            }
            else
            {
                _S41 = col_0;
            }
            if(_S46)
            {
                _S42 = i32(3) - row_0;
            }
            else
            {
                _S42 = row_0;
            }
            var sampleColRow_0 : vec2<i32> = vec2<i32>(_S41, _S42);
            var fSrcSampleOffset_1 : vec2<f32> = _S44 + (_S47 + vec2<f32>(sampleColRow_0));
            var fOnScreenFactor_0 : f32 = f32(IsOnScreen_0(_S43 + offsetTL_0 + sampleColRow_0, RenderSize_0()));
            if(!bIsInitialSample_0)
            {
                var fSampleWeight_2 : f32 = fOnScreenFactor_0 * GetUpsampleLanczosWeight_0(fSrcSampleOffset_1, _S48);
                (*data_5).fUpsampledColor_0 = (*data_5).fUpsampledColor_0 + fSamples_0[iSampleIndex_2] * vec3<f32>(fSampleWeight_2);
                (*data_5).fUpsampledWeight_0 = (*data_5).fUpsampledWeight_0 + fSampleWeight_2;
            }
            var fBoxSampleWeight_0 : f32 = exp(-2.2999999523162842f * dot(fSrcSampleOffset_1, fSrcSampleOffset_1)) * fOnScreenFactor_0;
            var bInitialSample_1 : bool;
            if(row_0 == i32(0))
            {
                bInitialSample_1 = col_0 == i32(0);
            }
            else
            {
                bInitialSample_1 = false;
            }
            var _S49 : i32 = iSampleIndex_2;
            var _S50 : RectificationBox_0 = (*data_5).clippingBox_0;
            RectificationBoxAddSample_0(bInitialSample_1, &(_S50), fSamples_0[_S49], fBoxSampleWeight_0);
            (*data_5).clippingBox_0 = _S50;
            var iSampleIndex_4 : i32 = iSampleIndex_2 + i32(1);
            col_0 = col_0 + i32(1);
            iSampleIndex_2 = iSampleIndex_4;
        }
        row_0 = row_0 + i32(1);
    }
    var _S51 : RectificationBox_0 = (*data_5).clippingBox_0;
    RectificationBoxComputeVarianceBoxData_0(&(_S51));
    (*data_5).clippingBox_0 = _S51;
    var _S52 : f32 = (*data_5).fUpsampledWeight_0 * f32((((*data_5).fUpsampledWeight_0) > 6.0999998822808266e-05f));
    (*data_5).fUpsampledWeight_0 = _S52;
    if((_S52 > 6.0999998822808266e-05f))
    {
        var _S53 : vec3<f32> = (*data_5).fUpsampledColor_0 / vec3<f32>((*data_5).fUpsampledWeight_0);
        (*data_5).fUpsampledWeight_0 = (*data_5).fUpsampledWeight_0 * 0.046250000596046448f;
        var _S54 : vec3<f32> = _S53;
        Deringing_0((*data_5).clippingBox_0, &(_S54));
        (*data_5).fUpsampledColor_0 = _S54;
    }
    if(bIsInitialSample_0)
    {
        (*data_5).fUpsampledColor_0 = RGBToYCoCg_0(InverseTonemap_0(YCoCgToRGB_0((*data_5).clippingBox_0.boxCenter_0)));
        (*data_5).fUpsampledWeight_0 = 1.0f;
        (*data_5).fHistoryWeight_0 = 0.0f;
    }
    return;
}

fn ffxPow_0( x_15 : f32,  y_11 : f32) -> f32
{
    return pow(x_15, y_11);
}

fn ffxLerp_1( x_16 : vec3<f32>,  y_12 : vec3<f32>,  t_2 : f32) -> vec3<f32>
{
    return mix(x_16, y_12, vec3<f32>(t_2));
}

fn RectifyHistory_0( params_7 : AccumulationPassCommonParams_0,  data_6 : ptr<function, AccumulationPassData_0>)
{
    var fScaledBoxVec_0 : vec3<f32> = (*data_6).clippingBox_0.boxVec_0 * vec3<f32>(1.7000000476837158f, 1.0f, 1.0f) * vec3<f32>(ffxLerp_0(3.0f, 1.0f, ffxMax_1(ffxSaturate_0(params_7.f4KVelocity_0 / 20.0f), ffxMax_1(ffxSaturate_0(0.75f - params_7.fFarthestDepthInMeters_0 / 20.0f), ffxMax_1(1.0f - params_7.fAccumulation_0, ffxMax_1(ffxPow_0(params_7.fReactiveMask_0, 0.5f), params_7.fShadingChange_0))))));
    var fTransformedHistoryColor_0 : vec3<f32> = ((*data_6).fHistoryColor_0 - (*data_6).clippingBox_0.boxCenter_0) / ffxMax_4(fScaledBoxVec_0, vec3<f32>(1.19299997436428384e-07f, 1.19299997436428384e-07f, 1.19299997436428384e-07f));
    if(((length(fTransformedHistoryColor_0)) > 1.0f))
    {
        (*data_6).fHistoryColor_0 = ffxLerp_1(normalize(fTransformedHistoryColor_0) * fScaledBoxVec_0 + (*data_6).clippingBox_0.boxCenter_0, (*data_6).fHistoryColor_0, ffxSaturate_0(ffxMax_1(params_7.fLumaInstabilityFactor_0, (*data_6).fLockContributionThisFrame_0) * params_7.fAccumulation_0 * (1.0f - params_7.fDisocclusion_0)));
    }
    return;
}

fn Accumulate_0( params_8 : AccumulationPassCommonParams_0,  data_7 : ptr<function, AccumulationPassData_0>)
{
    var _S55 : f32 = ffxMax_1(6.0999998822808266e-05f, (*data_7).fHistoryWeight_0 * f32((((*data_7).fHistoryWeight_0) > 6.0999998822808266e-05f)) + (*data_7).fUpsampledWeight_0);
    (*data_7).fHistoryWeight_0 = _S55;
    var _S56 : vec3<f32> = RGBToYCoCg_0(Tonemap_0(YCoCgToRGB_0((*data_7).fUpsampledColor_0)));
    (*data_7).fUpsampledColor_0 = _S56;
    (*data_7).fHistoryColor_0 = InverseTonemap_0(YCoCgToRGB_0(ffxLerp_1(RGBToYCoCg_0(Tonemap_0(YCoCgToRGB_0((*data_7).fHistoryColor_0))), _S56, ffxSaturate_0((*data_7).fUpsampledWeight_0 / _S55))));
    return;
}

fn StoreInternalColorAndWeight_0( iPxPos_2 : vec2<u32>,  fColorAndWeight_0 : vec4<f32>)
{
    textureStore((rw_internal_upscaled_color_0), (iPxPos_2), (fColorAndWeight_0));
    return;
}

fn StoreUpscaledOutput_0( iPxPos_3 : vec2<u32>,  fColor_1 : vec3<f32>)
{
    textureStore((rw_upscaled_output_0), (iPxPos_3), (vec4<f32>(fColor_1, 1.0f)));
    return;
}

fn Accumulate_1( iPxHrPos_3 : vec2<i32>)
{
    var params_9 : AccumulationPassCommonParams_0;
    var data_8 : AccumulationPassData_0;
    InitPassData_0(iPxHrPos_3, &(params_9), &(data_8));
    var _S57 : bool;
    if(params_9.bIsExistingSample_0)
    {
        _S57 = !params_9.bIsNewSample_0;
    }
    else
    {
        _S57 = false;
    }
    if(_S57)
    {
        ReprojectHistoryColor_0(params_9, &(data_8));
    }
    UpdateLockStatus_0(params_9, &(data_8));
    ComputeBaseAccumulationWeight_0(params_9, &(data_8));
    ComputeUpsampledColorAndWeight_0(params_9, &(data_8));
    RectifyHistory_0(params_9, &(data_8));
    Accumulate_0(params_9, &(data_8));
    var _S58 : vec3<f32> = ffxMax_4(data_8.fHistoryColor_0 / vec3<f32>(Exposure_0()), vec3<f32>(0.0f, 0.0f, 0.0f));
    data_8.fHistoryColor_0 = _S58;
    var _S59 : vec2<u32> = vec2<u32>(iPxHrPos_3);
    StoreInternalColorAndWeight_0(_S59, vec4<f32>(_S58, data_8.fLock_0));
    if (!applySharpening) { StoreUpscaledOutput_0(_S59, _S58); }
    return;
}

@compute
@workgroup_size(8, 8, 1)
fn CS(@builtin(global_invocation_id) iDispatchThreadId_0 : vec3<u32>)
{
    Accumulate_1(vec2<i32>(iDispatchThreadId_0.xy));
    return;
}

