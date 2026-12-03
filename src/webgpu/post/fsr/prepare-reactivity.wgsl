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

// Port of ffx_fsr3upscaler_prepare_reactivity_pass.hlsl (60f4ea8), Slang WGSL backend.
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
@group(0) @binding(1) var r_dilated_motion_vectors_0 : texture_2d<f32>;

@group(0) @binding(2) var r_dilated_depth_0 : texture_2d<f32>;

@group(0) @binding(3) var<storage, read> r_reconstructed_previous_nearest_depth_0 : array<u32>;

@group(0) @binding(4) var r_reactive_mask_0 : texture_2d<f32>;

@group(0) @binding(5) var r_shading_change_0 : texture_2d<f32>;

@group(0) @binding(6) var s_LinearClamp_0 : sampler;

@group(0) @binding(7) var r_transparency_and_composition_mask_0 : texture_2d<f32>;

@group(0) @binding(8) var r_accumulation_0 : texture_2d<f32>;

@group(0) @binding(9) var rw_accumulation_0 : texture_storage_2d<rgba8unorm, write>;

@group(0) @binding(10) var rw_dilated_reactive_masks_0 : texture_storage_2d<rgba8unorm, write>;

@group(0) @binding(11) var r_current_luma_0 : texture_2d<f32>;

@group(0) @binding(12) var r_input_exposure_0 : texture_2d<f32>;

@group(0) @binding(13) var rw_new_locks_0 : texture_storage_2d<rgba8unorm, write>;

fn RenderSize_0() -> vec2<i32>
{
    return cbFSR3Upscaler_0.iRenderSize_0;
}

fn LoadDilatedMotionVector_0( iPxInput_0 : vec2<u32>) -> vec2<f32>
{
    var _S1 : vec3<i32> = vec3<i32>(vec3<u32>(iPxInput_0, u32(0)));
    return (textureLoad((r_dilated_motion_vectors_0), ((_S1)).xy, ((_S1)).z).xy);
}

fn Get4KVelocity_0( fMotionVector_0 : vec2<f32>) -> f32
{
    return length(fMotionVector_0 * vec2<f32>(3840.0f, 2160.0f));
}

fn LoadDilatedDepth_0( iPxInput_1 : vec2<u32>) -> f32
{
    var _S2 : vec3<i32> = vec3<i32>(vec3<u32>(iPxInput_1, u32(0)));
    return (textureLoad((r_dilated_depth_0), ((_S2)).xy, ((_S2)).z).x);
}

fn DeviceToViewSpaceTransformFactors_0() -> vec4<f32>
{
    return cbFSR3Upscaler_0.fDeviceToViewDepth_0;
}

fn GetViewSpaceDepth_0( fDeviceDepth_0 : f32) -> f32
{
    var fDeviceToViewDepth_1 : vec4<f32> = DeviceToViewSpaceTransformFactors_0();
    return fDeviceToViewDepth_1[i32(1)] / (fDeviceDepth_0 - fDeviceToViewDepth_1[i32(0)]);
}

fn ViewSpaceToMetersFactor_0() -> f32
{
    return cbFSR3Upscaler_0.fViewSpaceToMetersFactor_0;
}

fn GetViewSpaceDepthInMeters_0( fDeviceDepth_1 : f32) -> f32
{
    return GetViewSpaceDepth_0(fDeviceDepth_1) * ViewSpaceToMetersFactor_0();
}

fn ffxMin_0( x_0 : f32,  y_0 : f32) -> f32
{
    return min(x_0, y_0);
}

fn ffxSaturate_0( x_1 : f32) -> f32
{
    return saturate(x_1);
}

fn ffxLerp_0( x_2 : f32,  y_1 : f32,  t_0 : f32) -> f32
{
    return mix(x_2, y_1, t_0);
}

fn ReconstructedDepthMvPxThreshold_0( fNearestDepthInMeters_0 : f32) -> f32
{
    return ffxLerp_0(0.25f, 0.75f, ffxSaturate_0(fNearestDepthInMeters_0 / 100.0f));
}

fn ffxFract_0( x_3 : vec2<f32>) -> vec2<f32>
{
    return x_3 - floor(x_3);
}

struct BilinearSamplingData_0
{
     iOffsets_0 : array<vec2<i32>, i32(4)>,
     fWeights_0 : array<f32, i32(4)>,
     iBasePos_0 : vec2<i32>,
};

fn GetBilinearSamplingData_0( fUv_0 : vec2<f32>,  iSize_0 : vec2<i32>) -> BilinearSamplingData_0
{
    var fPxSample_0 : vec2<f32> = fUv_0 * vec2<f32>(iSize_0) - vec2<f32>(0.5f, 0.5f);
    var data_0 : BilinearSamplingData_0;
    data_0.iBasePos_0 = vec2<i32>(floor(fPxSample_0));
    var fPxFrac_0 : vec2<f32> = ffxFract_0(fPxSample_0);
    data_0.iOffsets_0[i32(0)] = vec2<i32>(i32(0), i32(0));
    data_0.iOffsets_0[i32(1)] = vec2<i32>(i32(1), i32(0));
    data_0.iOffsets_0[i32(2)] = vec2<i32>(i32(0), i32(1));
    data_0.iOffsets_0[i32(3)] = vec2<i32>(i32(1), i32(1));
    var _S3 : f32 = fPxFrac_0.x;
    var _S4 : f32 = 1.0f - _S3;
    var _S5 : f32 = fPxFrac_0.y;
    var _S6 : f32 = 1.0f - _S5;
    data_0.fWeights_0[i32(0)] = _S4 * _S6;
    data_0.fWeights_0[i32(1)] = _S3 * _S6;
    data_0.fWeights_0[i32(2)] = _S4 * _S5;
    data_0.fWeights_0[i32(3)] = _S3 * _S5;
    return data_0;
}

fn ffxMin_1( x_4 : i32,  y_2 : i32) -> i32
{
    return min(x_4, y_2);
}

fn ffxMax_0( x_5 : i32,  y_3 : i32) -> i32
{
    return max(x_5, y_3);
}

fn ClampLoad_0( iPxSample_0 : vec2<i32>,  iPxOffset_0 : vec2<i32>,  iTextureSize_0 : vec2<i32>) -> vec2<i32>
{
    var _S7 : vec2<i32> = iPxSample_0 + iPxOffset_0;
    var result_0 : vec2<i32> = _S7;
    result_0[i32(0)] = ffxMax_0(i32(0), ffxMin_1(_S7.x, iTextureSize_0.x - i32(1)));
    result_0[i32(1)] = ffxMax_0(i32(0), ffxMin_1(result_0.y, iTextureSize_0.y - i32(1)));
    return result_0;
}

fn IsOnScreen_0( pos_0 : vec2<i32>,  size_0 : vec2<i32>) -> bool
{
    return (all(((vec2<u32>(pos_0) < vec2<u32>(size_0)))));
}

fn LoadReconstructedPrevDepth_0( iPxPos_0 : vec2<u32>) -> f32
{
    var _S8 : vec2<i32> = RenderSize_0();
    var _S9 : f32;
    if((all(((iPxPos_0 < vec2<u32>(_S8))))))
    {
        _S9 = (bitcast<f32>((r_reconstructed_previous_nearest_depth_0[iPxPos_0.y * u32(_S8.x) + iPxPos_0.x])));
    }
    else
    {
        _S9 = 0.0f;
    }
    return _S9;
}

fn ffxMax_1( x_6 : f32,  y_4 : f32) -> f32
{
    return max(x_6, y_4);
}

fn ComputeDisocclusions_0( fUv_1 : vec2<f32>,  fMotionVector_1 : vec2<f32>,  fCurrentDepthViewSpace_0 : f32) -> f32
{
    var _S10 : vec2<i32> = RenderSize_0();
    var _S11 : BilinearSamplingData_0 = GetBilinearSamplingData_0(fUv_1 + fMotionVector_1 * vec2<f32>(f32(((Get4KVelocity_0(fMotionVector_1)) > (ReconstructedDepthMvPxThreshold_0(ffxMin_0(fCurrentDepthViewSpace_0 * ViewSpaceToMetersFactor_0(), 65504.0f)))))), _S10);
    var bPotentialDisocclusion_0 : bool = true;
    var iSampleIndex_0 : i32 = i32(0);
    var fDisocclusion_0 : f32 = 0.0f;
    var fWeightSum_0 : f32 = 0.0f;
    loop
    {
        var _S12 : bool;
        if((iSampleIndex_0 < i32(4)))
        {
            _S12 = bPotentialDisocclusion_0;
        }
        else
        {
            _S12 = false;
        }
        if(_S12)
        {
        }
        else
        {
            break;
        }
        var iSamplePos_0 : vec2<i32> = ClampLoad_0(_S11.iBasePos_0, _S11.iOffsets_0[iSampleIndex_0], _S10);
        var bPotentialDisocclusion_1 : bool;
        var fWeightSum_1 : f32;
        if(IsOnScreen_0(iSamplePos_0, _S10))
        {
            var _S13 : i32 = iSampleIndex_0;
            var fDisocclusion_1 : f32;
            if(((_S11.fWeights_0[iSampleIndex_0]) > 0.00060999998822808266f))
            {
                var fPrevNearestDepthViewSpace_0 : f32 = GetViewSpaceDepth_0(LoadReconstructedPrevDepth_0(vec2<u32>(iSamplePos_0)));
                var fDepthDifference_0 : f32 = fCurrentDepthViewSpace_0 - fPrevNearestDepthViewSpace_0;
                if(bPotentialDisocclusion_0)
                {
                    bPotentialDisocclusion_1 = (fDepthDifference_0 > 1.17549435082228751e-38f);
                }
                else
                {
                    bPotentialDisocclusion_1 = false;
                }
                if(bPotentialDisocclusion_1)
                {
                    var fWeightSum_2 : f32 = fWeightSum_0 + _S11.fWeights_0[_S13];
                    fDisocclusion_1 = fDisocclusion_0 + ffxSaturate_0(1.3699999726668466e-05f * length(vec2<f32>(_S10) * vec2<f32>(0.5f)) * ffxMax_1(fCurrentDepthViewSpace_0, fPrevNearestDepthViewSpace_0) / fDepthDifference_0) * _S11.fWeights_0[_S13];
                    fWeightSum_1 = fWeightSum_2;
                }
                else
                {
                    fDisocclusion_1 = fDisocclusion_0;
                    fWeightSum_1 = fWeightSum_0;
                }
            }
            else
            {
                bPotentialDisocclusion_1 = bPotentialDisocclusion_0;
                fDisocclusion_1 = fDisocclusion_0;
                fWeightSum_1 = fWeightSum_0;
            }
            fDisocclusion_0 = fDisocclusion_1;
        }
        else
        {
            bPotentialDisocclusion_1 = bPotentialDisocclusion_0;
            fWeightSum_1 = fWeightSum_0;
        }
        var _S14 : i32 = iSampleIndex_0 + i32(1);
        bPotentialDisocclusion_0 = bPotentialDisocclusion_1;
        iSampleIndex_0 = _S14;
        fWeightSum_0 = fWeightSum_1;
    }
    if(bPotentialDisocclusion_0)
    {
        bPotentialDisocclusion_0 = (fWeightSum_0 > 0.0f);
    }
    else
    {
        bPotentialDisocclusion_0 = false;
    }
    if(bPotentialDisocclusion_0)
    {
        fDisocclusion_0 = ffxSaturate_0(1.0f - fDisocclusion_0 / fWeightSum_0);
    }
    else
    {
        fDisocclusion_0 = 0.0f;
    }
    return fDisocclusion_0;
}

fn LoadReactiveMask_0( iPxPos_1 : vec2<u32>) -> f32
{
    var _S15 : vec3<i32> = vec3<i32>(vec3<u32>(iPxPos_1, u32(0)));
    return (textureLoad((r_reactive_mask_0), ((_S15)).xy, ((_S15)).z).x) * cbFSR3Upscaler_0.fReactivenessScale_0;
}

fn DilateReactiveMasks_0( iPxPos_2 : vec2<i32>,  fUv_2 : vec2<f32>) -> f32
{
    var fDilatedReactiveMasks_0 : f32 = 0.0f;
    var y_5 : i32 = i32(-1);
    loop
    {
        if((y_5 <= i32(1)))
        {
        }
        else
        {
            break;
        }
        var x_7 : i32 = i32(-1);
        loop
        {
            if((x_7 <= i32(1)))
            {
            }
            else
            {
                break;
            }
            var _S16 : f32 = ffxMax_1(fDilatedReactiveMasks_0, LoadReactiveMask_0(vec2<u32>(ClampLoad_0(iPxPos_2, vec2<i32>(x_7, y_5), RenderSize_0()))));
            var _S17 : i32 = x_7 + i32(1);
            fDilatedReactiveMasks_0 = _S16;
            x_7 = _S17;
        }
        y_5 = y_5 + i32(1);
    }
    return fDilatedReactiveMasks_0;
}

fn Jitter_0() -> vec2<f32>
{
    return cbFSR3Upscaler_0.fJitter_0;
}

fn ShadingChangeRenderSize_0() -> vec2<i32>
{
    return vec2<i32>(vec2<f32>(RenderSize_0()) * vec2<f32>(0.5f));
}

fn MaxRenderSize_0() -> vec2<i32>
{
    return cbFSR3Upscaler_0.iMaxRenderSize_0;
}

fn ShadingChangeMaxRenderSize_0() -> vec2<i32>
{
    return vec2<i32>(vec2<f32>(MaxRenderSize_0()) * vec2<f32>(0.5f));
}

fn ffxMin_2( x_8 : vec2<f32>,  y_6 : vec2<f32>) -> vec2<f32>
{
    return min(x_8, y_6);
}

fn ffxMax_2( x_9 : vec2<f32>,  y_7 : vec2<f32>) -> vec2<f32>
{
    return max(x_9, y_7);
}

fn ClampUv_0( fUv_3 : vec2<f32>,  iTextureSize_1 : vec2<i32>,  iResourceSize_0 : vec2<i32>) -> vec2<f32>
{
    var _S18 : vec2<f32> = vec2<f32>(iTextureSize_1);
    const _S19 : vec2<f32> = vec2<f32>(0.5f, 0.5f);
    return ffxMax_2(_S19, ffxMin_2(fUv_3 * _S18, _S18 - _S19)) / vec2<f32>(iResourceSize_0);
}

fn SampleShadingChange_0( fUV_0 : vec2<f32>) -> f32
{
    return (textureSampleLevel((r_shading_change_0), (s_LinearClamp_0), (fUV_0), (0.0f)).x) * cbFSR3Upscaler_0.fShadingChangeScale_0;
}

fn ComputeShadingChange_0( fUv_4 : vec2<f32>) -> f32
{
    return ffxSaturate_0(SampleShadingChange_0(ClampUv_0(fUv_4 - Jitter_0() / vec2<f32>(RenderSize_0()), ShadingChangeRenderSize_0(), ShadingChangeMaxRenderSize_0())));
}

fn MinDividedByMax_0( v0_0 : f32,  v1_0 : f32) -> f32
{
    var m_0 : f32 = ffxMax_1(v0_0, v1_0);
    var _S20 : f32;
    if(m_0 != 0.0f)
    {
        _S20 = ffxMin_0(v0_0, v1_0) / m_0;
    }
    else
    {
        _S20 = 0.0f;
    }
    return _S20;
}

fn ComputeMotionDivergence_0( fUv_5 : vec2<f32>,  fMotionVector_2 : vec2<f32>,  fCurrentDepthSample_0 : f32) -> f32
{
    var _S21 : vec2<u32> = vec2<u32>(vec2<i32>((fUv_5 + fMotionVector_2) * vec2<f32>(RenderSize_0())));
    var f4KVelocity_0 : f32 = Get4KVelocity_0(fMotionVector_2);
    return (1.0f - ffxSaturate_0(Get4KVelocity_0(LoadDilatedMotionVector_0(_S21)) / f4KVelocity_0)) * MinDividedByMax_0(GetViewSpaceDepthInMeters_0(LoadDilatedDepth_0(_S21)), GetViewSpaceDepthInMeters_0(fCurrentDepthSample_0)) * ffxSaturate_0(f4KVelocity_0 / 10.0f);
}

fn GetTransparencyAndCompositionMaskResourceDimensions_0() -> vec2<i32>
{
    var uWidth_0 : u32;
    var uHeight_0 : u32;
    {var dim = textureDimensions((r_transparency_and_composition_mask_0));((uWidth_0)) = dim.x;((uHeight_0)) = dim.y;};
    return vec2<i32>(i32(uWidth_0), i32(uHeight_0));
}

fn SampleTransparencyAndCompositionMask_0( fUV_1 : vec2<f32>) -> f32
{
    return (textureSampleLevel((r_transparency_and_composition_mask_0), (s_LinearClamp_0), (fUV_1), (0.0f)).x);
}

fn DilateTransparencyAndCompositionMasks_0( iPxPos_3 : vec2<i32>,  fUv_6 : vec2<f32>) -> f32
{
    return SampleTransparencyAndCompositionMask_0(ClampUv_0(fUv_6, RenderSize_0(), GetTransparencyAndCompositionMaskResourceDimensions_0()));
}

fn IsUvInside_0( fUv_7 : vec2<f32>) -> bool
{
    var _S22 : f32 = fUv_7.x;
    var _S23 : bool;
    if((_S22 >= 0.0f))
    {
        _S23 = (_S22 <= 1.0f);
    }
    else
    {
        _S23 = false;
    }
    if(_S23)
    {
        var _S24 : f32 = fUv_7.y;
        if((_S24 >= 0.0f))
        {
            _S23 = (_S24 <= 1.0f);
        }
        else
        {
            _S23 = false;
        }
    }
    else
    {
        _S23 = false;
    }
    return _S23;
}

fn PreviousFrameRenderSize_0() -> vec2<i32>
{
    return cbFSR3Upscaler_0.iPreviousFrameRenderSize_0;
}

fn SampleAccumulation_0( fUV_2 : vec2<f32>) -> f32
{
    return (textureSampleLevel((r_accumulation_0), (s_LinearClamp_0), (fUV_2), (0.0f)).x);
}

fn AccumulationAddedPerFrame_0() -> f32
{
    return cbFSR3Upscaler_0.fAccumulationAddedPerFrame_0;
}

fn MinDisocclusionAccumulation_0() -> f32
{
    return cbFSR3Upscaler_0.fMinDisocclusionAccumulation_0;
}

fn StoreAccumulation_0( iPxPos_4 : vec2<u32>,  fAccumulation_0 : f32)
{
    textureStore((rw_accumulation_0), (iPxPos_4), vec4<f32>((fAccumulation_0), 0, 0, 1));
    return;
}

fn UpdateAccumulation_0( iPxPos_5 : vec2<i32>,  fUv_8 : vec2<f32>,  fMotionVector_3 : vec2<f32>,  fDisocclusion_2 : f32,  fShadingChange_0 : f32) -> f32
{
    var fReprojectedUv_0 : vec2<f32> = fUv_8 + fMotionVector_3;
    var fAccumulation_1 : f32;
    if(IsUvInside_0(fReprojectedUv_0))
    {
        fAccumulation_1 = ffxSaturate_0(SampleAccumulation_0(ClampUv_0(fReprojectedUv_0, PreviousFrameRenderSize_0(), MaxRenderSize_0())));
    }
    else
    {
        fAccumulation_1 = 0.0f;
    }
    var fAccumulation_2 : f32 = ffxLerp_0(fAccumulation_1, 0.0f, fShadingChange_0);
    var fAccumulation_3 : f32 = ffxLerp_0(fAccumulation_2, ffxMin_0(MinDisocclusionAccumulation_0(), fAccumulation_2), fDisocclusion_2);
    var fAccumulation_4 : f32 = fAccumulation_3 * f32(((round(fAccumulation_3 * 100.0f)) > 1.0f));
    StoreAccumulation_0(vec2<u32>(iPxPos_5), ffxSaturate_0(fAccumulation_4 + AccumulationAddedPerFrame_0()));
    return fAccumulation_4;
}

fn StoreDilatedReactiveMasks_0( iPxPos_6 : vec2<u32>,  fDilatedReactiveMasks_1 : vec4<f32>)
{
    textureStore((rw_dilated_reactive_masks_0), (iPxPos_6), (fDilatedReactiveMasks_1));
    return;
}

fn LoadCurrentLuma_0( iPxPos_7 : vec2<u32>) -> f32
{
    var _S25 : vec3<i32> = vec3<i32>(vec3<u32>(iPxPos_7, u32(0)));
    return (textureLoad((r_current_luma_0), ((_S25)).xy, ((_S25)).z).x);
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

fn ComputeThinFeatureConfidence_0( iPxPos_8 : vec2<i32>) -> f32
{
    var _S27 : array<vec2<i32>, i32(9)> = array<vec2<i32>, i32(9)>( vec2<i32>(i32(0), i32(0)), vec2<i32>(i32(-1), i32(-1)), vec2<i32>(i32(0), i32(-1)), vec2<i32>(i32(1), i32(-1)), vec2<i32>(i32(-1), i32(0)), vec2<i32>(i32(1), i32(0)), vec2<i32>(i32(-1), i32(1)), vec2<i32>(i32(0), i32(1)), vec2<i32>(i32(1), i32(1)) );
    var fSamples_0 : array<f32, i32(9)>;
    var fLumaMin_0 : f32 = 3.4028234663852886e+38f;
    var fLumaMax_0 : f32 = 1.17549435082228751e-38f;
    var iSampleIndex_1 : i32 = i32(0);
    loop
    {
        if((iSampleIndex_1 < i32(9)))
        {
        }
        else
        {
            break;
        }
        var _S28 : f32 = LoadCurrentLuma_0(vec2<u32>(ClampLoad_0(iPxPos_8, _S27[iSampleIndex_1], RenderSize_0()))) * Exposure_0();
        fSamples_0[iSampleIndex_1] = _S28;
        var _S29 : f32 = ffxMin_0(fLumaMin_0, _S28);
        var _S30 : f32 = ffxMax_1(fLumaMax_0, _S28);
        var iSampleIndex_2 : i32 = iSampleIndex_1 + i32(1);
        fLumaMin_0 = _S29;
        fLumaMax_0 = _S30;
        iSampleIndex_1 = iSampleIndex_2;
    }
    var _S31 : array<u32, i32(4)> = array<u32, i32(4)>( u32(23), u32(45), u32(209), u32(417) );
    var fDissimilarLumaMin_0 : f32 = 3.4028234663852886e+38f;
    var fDissimilarLumaMax_0 : f32 = 0.0f;
    iSampleIndex_1 = i32(1);
    var iBitIndex_0 : i32 = i32(1);
    var uPatternMask_0 : u32 = u32(1);
    loop
    {
        if((iSampleIndex_1 < i32(9)))
        {
        }
        else
        {
            break;
        }
        var _S32 : i32 = iSampleIndex_1;
        if(((abs(fSamples_0[_S32] - fSamples_0[i32(0)]) / (fLumaMax_0 - fLumaMin_0)) < 0.89999997615814209f))
        {
            uPatternMask_0 = (uPatternMask_0 | (((u32(1) << (u32(iBitIndex_0))))));
        }
        else
        {
            var _S33 : f32 = ffxMax_1(fDissimilarLumaMax_0, fSamples_0[_S32]);
            fDissimilarLumaMin_0 = ffxMin_0(fDissimilarLumaMin_0, fSamples_0[_S32]);
            fDissimilarLumaMax_0 = _S33;
        }
        var iBitIndex_1 : i32 = iBitIndex_0 + i32(1);
        iSampleIndex_1 = iSampleIndex_1 + i32(1);
        iBitIndex_0 = iBitIndex_1;
    }
    var bIsRidge_0 : bool;
    if(((fSamples_0[i32(0)]) > fDissimilarLumaMax_0))
    {
        bIsRidge_0 = true;
    }
    else
    {
        bIsRidge_0 = ((fSamples_0[i32(0)]) < fDissimilarLumaMin_0);
    }
    if(false == bIsRidge_0)
    {
        return 0.0f;
    }
    var i_0 : i32 = i32(0);
    loop
    {
        if((u32(i_0) < u32(4)))
        {
        }
        else
        {
            break;
        }
        if(((uPatternMask_0 & ((_S31[i_0])))) == (_S31[i_0]))
        {
            return 0.0f;
        }
        i_0 = i_0 + i32(1);
    }
    return 1.0f - fLumaMin_0 / fLumaMax_0;
}

fn UpscaleSize_0() -> vec2<i32>
{
    return cbFSR3Upscaler_0.iUpscaleSize_0;
}

fn ComputeHrPosFromLrPos_0( iPxLrPos_0 : vec2<i32>) -> vec2<i32>
{
    return vec2<i32>(floor((vec2<f32>(iPxLrPos_0) + vec2<f32>(0.5f) - Jitter_0()) * vec2<f32>(UpscaleSize_0()) * (1.0 / vec2<f32>(RenderSize_0()))));
}

fn StoreNewLocks_0( iPxPos_9 : vec2<u32>,  newLock_0 : f32)
{
    textureStore((rw_new_locks_0), (iPxPos_9), vec4<f32>((newLock_0), 0, 0, 1));
    return;
}

fn PrepareReactivity_0( iPxPos_10 : vec2<i32>)
{
    var fUv_9 : vec2<f32> = (vec2<f32>(iPxPos_10) + vec2<f32>(0.5f)) / vec2<f32>(RenderSize_0());
    var _S34 : vec2<u32> = vec2<u32>(iPxPos_10);
    var fMotionVector_4 : vec2<f32> = LoadDilatedMotionVector_0(_S34);
    var fDilatedDepth_0 : f32 = LoadDilatedDepth_0(_S34);
    var fDisocclusion_3 : f32 = ComputeDisocclusions_0(fUv_9, fMotionVector_4, GetViewSpaceDepth_0(fDilatedDepth_0));
    var fShadingChange_1 : f32 = ffxMax_1(DilateReactiveMasks_0(iPxPos_10, fUv_9), ComputeShadingChange_0(fUv_9));
    var fFinalReactiveness_0 : f32 = ffxMax_1(ComputeMotionDivergence_0(fUv_9, fMotionVector_4, fDilatedDepth_0), DilateTransparencyAndCompositionMasks_0(iPxPos_10, fUv_9));
    var fAccumulation_5 : f32 = UpdateAccumulation_0(iPxPos_10, fUv_9, fMotionVector_4, fDisocclusion_3, fShadingChange_1);
    var fOutput_0 : vec4<f32>;
    fOutput_0[i32(0)] = fFinalReactiveness_0;
    fOutput_0[i32(1)] = fDisocclusion_3;
    fOutput_0[i32(2)] = fShadingChange_1;
    fOutput_0[i32(3)] = fAccumulation_5;
    StoreDilatedReactiveMasks_0(_S34, fOutput_0);
    var fLockStrength_0 : f32 = ComputeThinFeatureConfidence_0(iPxPos_10);
    if((fLockStrength_0 > 0.0099999997764825821f))
    {
        StoreNewLocks_0(vec2<u32>(ComputeHrPosFromLrPos_0(iPxPos_10)), fLockStrength_0);
    }
    return;
}

@compute
@workgroup_size(8, 8, 1)
fn CS(@builtin(global_invocation_id) iDispatchThreadId_0 : vec3<u32>)
{
    PrepareReactivity_0(vec2<i32>(iDispatchThreadId_0.xy));
    return;
}

