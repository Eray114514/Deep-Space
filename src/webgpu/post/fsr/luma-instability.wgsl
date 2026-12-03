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

// Port of ffx_fsr3upscaler_luma_instability_pass.hlsl (60f4ea8), Slang WGSL backend.
// See tools/fsr/port-shaders.py for the annotated WebGPU adaptations.
@group(0) @binding(0) var r_dilated_motion_vectors_0 : texture_2d<f32>;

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

@group(0) @binding(1) var<uniform> cbFSR3Upscaler_0 : SLANG_ParameterGroup_cbFSR3Upscaler_std140_0;
@group(0) @binding(2) var r_dilated_reactive_masks_0 : texture_2d<f32>;

@group(0) @binding(3) var s_LinearClamp_0 : sampler;

@group(0) @binding(4) var r_current_luma_0 : texture_2d<f32>;

@group(0) @binding(5) var r_input_exposure_0 : texture_2d<f32>;

@group(0) @binding(6) var r_luma_history_0 : texture_2d<f32>;

@group(0) @binding(7) var r_farthest_depth_mip1_0 : texture_2d<f32>;

@group(0) @binding(8) var rw_luma_history_0 : texture_storage_2d<rgba16float, write>;

@group(0) @binding(9) var rw_luma_instability_0 : texture_storage_2d<rgba16float, write>;

fn LoadDilatedMotionVector_0( iPxInput_0 : vec2<u32>) -> vec2<f32>
{
    var _S1 : vec3<i32> = vec3<i32>(vec3<u32>(iPxInput_0, u32(0)));
    return (textureLoad((r_dilated_motion_vectors_0), ((_S1)).xy, ((_S1)).z).xy);
}

fn RenderSize_0() -> vec2<i32>
{
    return cbFSR3Upscaler_0.iRenderSize_0;
}

fn Jitter_0() -> vec2<f32>
{
    return cbFSR3Upscaler_0.fJitter_0;
}

fn PreviousFrameJitter_0() -> vec2<f32>
{
    return cbFSR3Upscaler_0.fPreviousFrameJitter_0;
}

fn PreviousFrameRenderSize_0() -> vec2<i32>
{
    return cbFSR3Upscaler_0.iPreviousFrameRenderSize_0;
}

fn IsUvInside_0( fUv_0 : vec2<f32>) -> bool
{
    var _S2 : f32 = fUv_0.x;
    var _S3 : bool;
    if((_S2 >= 0.0f))
    {
        _S3 = (_S2 <= 1.0f);
    }
    else
    {
        _S3 = false;
    }
    if(_S3)
    {
        var _S4 : f32 = fUv_0.y;
        if((_S4 >= 0.0f))
        {
            _S3 = (_S4 <= 1.0f);
        }
        else
        {
            _S3 = false;
        }
    }
    else
    {
        _S3 = false;
    }
    return _S3;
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

fn ClampUv_0( fUv_1 : vec2<f32>,  iTextureSize_0 : vec2<i32>,  iResourceSize_0 : vec2<i32>) -> vec2<f32>
{
    var _S5 : vec2<f32> = vec2<f32>(iTextureSize_0);
    const _S6 : vec2<f32> = vec2<f32>(0.5f, 0.5f);
    return ffxMax_0(_S6, ffxMin_0(fUv_1 * _S5, _S5 - _S6)) / vec2<f32>(iResourceSize_0);
}

fn SampleDilatedReactiveMasks_0( fUV_0 : vec2<f32>) -> vec4<f32>
{
    return (textureSampleLevel((r_dilated_reactive_masks_0), (s_LinearClamp_0), (fUV_0), (0.0f)));
}

fn ffxSaturate_0( x_2 : f32) -> f32
{
    return saturate(x_2);
}

fn SampleCurrentLuma_0( uv_0 : vec2<f32>) -> f32
{
    return (textureSampleLevel((r_current_luma_0), (s_LinearClamp_0), (uv_0), (0.0f)).x);
}

fn Exposure_0() -> f32
{
    const _S7 : vec3<i32> = vec3<i32>(vec3<u32>(vec2<u32>(u32(0), u32(0)), u32(0)));
    var exposure_0 : f32 = (textureLoad((r_input_exposure_0), ((_S7)).xy, ((_S7)).z).xy).x;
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

fn SampleLumaHistory_0( fUV_1 : vec2<f32>) -> vec4<f32>
{
    return (textureSampleLevel((r_luma_history_0), (s_LinearClamp_0), (fUV_1), (0.0f)));
}

fn DeltaPreExposure_0() -> f32
{
    return cbFSR3Upscaler_0.fDeltaPreExposure_0;
}

fn GetFarthestDepthMip1ResourceDimensions_0() -> vec2<i32>
{
    var uWidth_0 : u32;
    var uHeight_0 : u32;
    {var dim = textureDimensions((r_farthest_depth_mip1_0));((uWidth_0)) = dim.x;((uHeight_0)) = dim.y;};
    return vec2<i32>(i32(uWidth_0), i32(uHeight_0));
}

fn SampleFarthestDepthMip1_0( fUV_2 : vec2<f32>) -> f32
{
    return (textureSampleLevel((r_farthest_depth_mip1_0), (s_LinearClamp_0), (fUV_2), (0.0f)).x);
}

fn ffxMax_1( x_3 : f32,  y_2 : f32) -> f32
{
    return max(x_3, y_2);
}

fn ffxMin_1( x_4 : f32,  y_3 : f32) -> f32
{
    return min(x_4, y_3);
}

fn MinDividedByMax_0( v0_0 : f32,  v1_0 : f32,  fOnZeroReturnValue_0 : f32) -> f32
{
    var m_0 : f32 = ffxMax_1(v0_0, v1_0);
    var _S8 : f32;
    if(m_0 != 0.0f)
    {
        _S8 = ffxMin_1(v0_0, v1_0) / m_0;
    }
    else
    {
        _S8 = fOnZeroReturnValue_0;
    }
    return _S8;
}

fn MinDividedByMax_1( v0_1 : f32,  v1_1 : f32) -> f32
{
    var m_1 : f32 = ffxMax_1(v0_1, v1_1);
    var _S9 : f32;
    if(m_1 != 0.0f)
    {
        _S9 = ffxMin_1(v0_1, v1_1) / m_1;
    }
    else
    {
        _S9 = 0.0f;
    }
    return _S9;
}

struct LumaInstabilityFactorData_0
{
     fLumaHistory_0 : vec4<f32>,
     fLumaInstabilityFactor_0 : f32,
};

fn ComputeLumaInstabilityFactor_0( data_0 : LumaInstabilityFactorData_0,  fCurrentFrameLuma_0 : f32,  fFarthestDepthInMeters_0 : f32) -> LumaInstabilityFactorData_0
{
    var _S10 : LumaInstabilityFactorData_0 = data_0;
    var _S11 : f32 = fCurrentFrameLuma_0 - _S10.fLumaHistory_0[i32(0)];
    var fSimilarity0_0 : f32 = MinDividedByMax_0(fCurrentFrameLuma_0, _S10.fLumaHistory_0[i32(0)], 1.0f);
    var fLumaInstability_0 : f32;
    if((fSimilarity0_0 < 1.0f))
    {
        fLumaInstability_0 = fSimilarity0_0;
        var i_0 : i32 = i32(1);
        loop
        {
            if((i_0 <= i32(3)))
            {
            }
            else
            {
                break;
            }
            var fSimilarity1_0 : f32 = MinDividedByMax_1(fCurrentFrameLuma_0, _S10.fLumaHistory_0[i_0]);
            if((i32(sign((_S11)))) == (i32(sign((fCurrentFrameLuma_0 - _S10.fLumaHistory_0[i_0])))))
            {
                fLumaInstability_0 = ffxMax_1(fLumaInstability_0, fSimilarity1_0);
            }
            i_0 = i_0 + i32(1);
        }
        fLumaInstability_0 = f32((fLumaInstability_0 > fSimilarity0_0));
    }
    else
    {
        fLumaInstability_0 = 0.0f;
    }
    _S10.fLumaHistory_0[i32(3)] = _S10.fLumaHistory_0[i32(2)];
    _S10.fLumaHistory_0[i32(2)] = _S10.fLumaHistory_0[i32(1)];
    _S10.fLumaHistory_0[i32(1)] = _S10.fLumaHistory_0[i32(0)];
    _S10.fLumaHistory_0[i32(0)] = fCurrentFrameLuma_0;
    _S10.fLumaHistory_0 = _S10.fLumaHistory_0 / vec4<f32>(Exposure_0());
    _S10.fLumaInstabilityFactor_0 = fLumaInstability_0 * f32((_S10.fLumaHistory_0[i32(3)]) != 0.0f);
    return _S10;
}

fn Get4KVelocity_0( fMotionVector_0 : vec2<f32>) -> f32
{
    return length(fMotionVector_0 * vec2<f32>(3840.0f, 2160.0f));
}

fn StoreLumaHistory_0( iPxPos_0 : vec2<u32>,  fLumaHistory_1 : vec4<f32>)
{
    textureStore((rw_luma_history_0), (iPxPos_0), (fLumaHistory_1));
    return;
}

fn StoreLumaInstability_0( iPxPos_1 : vec2<u32>,  fLumaInstability_1 : f32)
{
    textureStore((rw_luma_instability_0), (iPxPos_1), vec4<f32>((fLumaInstability_1), 0, 0, 1));
    return;
}

fn LumaInstability_0( iPxPos_2 : vec2<i32>)
{
    var data_1 : LumaInstabilityFactorData_0;
    data_1.fLumaInstabilityFactor_0 = 0.0f;
    data_1.fLumaHistory_0 = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    var _S12 : vec2<u32> = vec2<u32>(iPxPos_2);
    var fDilatedMotionVector_0 : vec2<f32> = LoadDilatedMotionVector_0(_S12);
    var _S13 : vec2<i32> = RenderSize_0();
    var _S14 : vec2<f32> = vec2<f32>(_S13);
    var fUv_2 : vec2<f32> = (vec2<f32>(iPxPos_2) + vec2<f32>(0.5f)) / _S14;
    var fUvCurrFrameJittered_0 : vec2<f32> = fUv_2 + Jitter_0() / _S14;
    var _S15 : vec2<i32> = PreviousFrameRenderSize_0();
    var fReprojectedUv_0 : vec2<f32> = fUv_2 + PreviousFrameJitter_0() / vec2<f32>(_S15) + fDilatedMotionVector_0;
    if(IsUvInside_0(fReprojectedUv_0))
    {
        var _S16 : vec2<i32> = MaxRenderSize_0();
        var fUvReactive_HW_0 : vec2<f32> = ClampUv_0(fUvCurrFrameJittered_0, _S13, _S16);
        var fDilatedReactiveMasks_0 : vec4<f32> = SampleDilatedReactiveMasks_0(fUvReactive_HW_0);
        var fReactiveMask_0 : f32 = ffxSaturate_0(fDilatedReactiveMasks_0[i32(0)]);
        var fDisocclusion_0 : f32 = ffxSaturate_0(fDilatedReactiveMasks_0[i32(1)]);
        var fShadingChange_0 : f32 = ffxSaturate_0(fDilatedReactiveMasks_0[i32(2)]);
        if(((ffxSaturate_0(fDilatedReactiveMasks_0[i32(3)])) > 0.89999997615814209f))
        {
            var _S17 : f32 = Exposure_0();
            var fCurrentFrameLuma_1 : f32 = SampleCurrentLuma_0(fUvReactive_HW_0) * _S17;
            data_1.fLumaHistory_0 = SampleLumaHistory_0(ClampUv_0(fReprojectedUv_0, _S15, _S16)) * vec4<f32>(DeltaPreExposure_0()) * vec4<f32>(_S17);
            var _S18 : vec2<i32> = _S13 / vec2<i32>(i32(2));
            data_1 = ComputeLumaInstabilityFactor_0(data_1, fCurrentFrameLuma_1, SampleFarthestDepthMip1_0(ClampUv_0(fUvCurrFrameJittered_0, _S18, GetFarthestDepthMip1ResourceDimensions_0())));
            data_1.fLumaInstabilityFactor_0 = data_1.fLumaInstabilityFactor_0 * ((1.0f - ffxSaturate_0(Get4KVelocity_0(fDilatedMotionVector_0) / 20.0f)) * (1.0f - fDisocclusion_0) * (1.0f - fReactiveMask_0) * (1.0f - fShadingChange_0));
        }
    }
    StoreLumaHistory_0(_S12, data_1.fLumaHistory_0);
    StoreLumaInstability_0(_S12, data_1.fLumaInstabilityFactor_0);
    return;
}

@compute
@workgroup_size(8, 8, 1)
fn CS(@builtin(global_invocation_id) iDispatchThreadId_0 : vec3<u32>)
{
    LumaInstability_0(vec2<i32>(iDispatchThreadId_0.xy));
    return;
}

