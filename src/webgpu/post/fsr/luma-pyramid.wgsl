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

// Port of ffx_fsr3upscaler_luma_pyramid_pass.hlsl (60f4ea8), Slang WGSL backend.
// See tools/fsr/port-shaders.py for the annotated WebGPU adaptations.
struct SLANG_ParameterGroup_cbSPD_std140_0
{
    @align(16) mips_0 : u32,
    @align(4) numWorkGroups_0 : u32,
    @align(8) workGroupOffset_0 : vec2<u32>,
    @align(16) renderSize_0 : vec2<u32>,
};

@group(0) @binding(0) var<uniform> cbSPD_0 : SLANG_ParameterGroup_cbSPD_std140_0;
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
@group(0) @binding(2) var r_current_luma_0 : texture_2d<f32>;

@group(0) @binding(3) var r_farthest_depth_0 : texture_2d<f32>;

@group(0) @binding(4) var rw_spd_mip5_0 : texture_storage_2d<rgba16float, write>;

@group(0) @binding(5) var rw_farthest_depth_mip1_0 : texture_storage_2d<rgba16float, write>;

@group(0) @binding(6) var previousFrameInfo_0 : texture_2d<f32>;

@group(0) @binding(7) var rw_frame_info_0 : texture_storage_2d<rgba32float, write>;

fn MipCount_0() -> u32
{
    return cbSPD_0.mips_0;
}

fn NumWorkGroups_0() -> u32
{
    return cbSPD_0.numWorkGroups_0;
}

fn WorkGroupOffset_0() -> vec2<u32>
{
    return cbSPD_0.workGroupOffset_0;
}

fn ffxBitfieldExtract_0( src_0 : u32,  off_0 : u32,  bits_0 : u32) -> u32
{
    return (((src_0 >> (off_0))) & ((((u32(1) << (bits_0))) - u32(1))));
}

fn ffxBitfieldInsertMask_0( src_1 : u32,  ins_0 : u32,  bits_1 : u32) -> u32
{
    var mask_0 : u32 = ((u32(1) << (bits_1))) - u32(1);
    return (((ins_0 & (mask_0))) | (((src_1 & ((~mask_0))))));
}

fn ffxRemapForWaveReduction_0( a_0 : u32) -> vec2<u32>
{
    return vec2<u32>(ffxBitfieldInsertMask_0(ffxBitfieldExtract_0(a_0, u32(2), u32(3)), a_0, u32(1)), ffxBitfieldInsertMask_0(ffxBitfieldExtract_0(a_0, u32(3), u32(3)), ffxBitfieldExtract_0(a_0, u32(1), u32(2)), u32(2)));
}

fn RenderSize_0() -> vec2<i32>
{
    return cbFSR3Upscaler_0.iRenderSize_0;
}

fn ffxMin_0( x_0 : i32,  y_0 : i32) -> i32
{
    return min(x_0, y_0);
}

fn ffxMax_0( x_1 : i32,  y_1 : i32) -> i32
{
    return max(x_1, y_1);
}

fn ClampLoad_0( iPxSample_0 : vec2<i32>,  iPxOffset_0 : vec2<i32>,  iTextureSize_0 : vec2<i32>) -> vec2<i32>
{
    var _S1 : vec2<i32> = iPxSample_0 + iPxOffset_0;
    var result_0 : vec2<i32> = _S1;
    result_0[i32(0)] = ffxMax_0(i32(0), ffxMin_0(_S1.x, iTextureSize_0.x - i32(1)));
    result_0[i32(1)] = ffxMax_0(i32(0), ffxMin_0(result_0.y, iTextureSize_0.y - i32(1)));
    return result_0;
}

fn LoadCurrentLuma_0( iPxPos_0 : vec2<u32>) -> f32
{
    var _S2 : vec3<i32> = vec3<i32>(vec3<u32>(iPxPos_0, u32(0)));
    return (textureLoad((r_current_luma_0), ((_S2)).xy, ((_S2)).z).x);
}

fn ffxMax_1( x_2 : f32,  y_2 : f32) -> f32
{
    return max(x_2, y_2);
}

fn LoadFarthestDepth_0( iPxPos_1 : vec2<u32>) -> f32
{
    var _S3 : vec3<i32> = vec3<i32>(vec3<u32>(iPxPos_1, u32(0)));
    return (textureLoad((r_farthest_depth_0), ((_S3)).xy, ((_S3)).z).x);
}

fn SpdLoadSourceImage_0( iPxPos_2 : vec2<f32>,  slice_0 : u32) -> vec4<f32>
{
    var _S4 : vec2<u32> = vec2<u32>(ClampLoad_0(vec2<i32>(iPxPos_2), vec2<i32>(i32(0), i32(0)), RenderSize_0()));
    var fLuma_0 : f32 = LoadCurrentLuma_0(_S4);
    var fLogLuma_0 : f32 = ffxMax_1(6.0999998822808266e-05f, log(fLuma_0));
    var fFarthestDepthInMeters_0 : f32 = LoadFarthestDepth_0(_S4);
    var fOutput_0 : vec4<f32> = vec4<f32>(0.0f, 0.0f, 0.0f, 0.0f);
    fOutput_0[i32(0)] = fLogLuma_0;
    fOutput_0[i32(1)] = fLuma_0;
    fOutput_0[i32(2)] = fFarthestDepthInMeters_0;
    return fOutput_0;
}

fn SpdReduce4_0( v0_0 : vec4<f32>,  v1_0 : vec4<f32>,  v2_0 : vec4<f32>,  v3_0 : vec4<f32>) -> vec4<f32>
{
    return (v0_0 + v1_0 + v2_0 + v3_0) * vec4<f32>(0.25f);
}

fn SpdReduceLoadSourceImage4_0( i0_0 : vec2<u32>,  i1_0 : vec2<u32>,  i2_0 : vec2<u32>,  i3_0 : vec2<u32>,  slice_1 : u32) -> vec4<f32>
{
    return SpdReduce4_0(SpdLoadSourceImage_0(vec2<f32>(vec2<i32>(i0_0)), slice_1), SpdLoadSourceImage_0(vec2<f32>(vec2<i32>(i1_0)), slice_1), SpdLoadSourceImage_0(vec2<f32>(vec2<i32>(i2_0)), slice_1), SpdLoadSourceImage_0(vec2<f32>(vec2<i32>(i3_0)), slice_1));
}

fn SpdReduceLoadSourceImage_0( base_0 : vec2<u32>,  slice_2 : u32) -> vec4<f32>
{
    return SpdReduceLoadSourceImage4_0(base_0, base_0 + vec2<u32>(u32(0), u32(1)), base_0 + vec2<u32>(u32(1), u32(0)), base_0 + vec2<u32>(u32(1), u32(1)), slice_2);
}

fn StorePyramid_0( iPxPos_3 : vec2<i32>,  outValue_0 : vec2<f32>,  index_0 : u32)
{
    if(index_0 == u32(5))
    {
        textureStore((rw_spd_mip5_0), (vec2<u32>(iPxPos_3)), vec4<f32>((outValue_0), 0, 1));
    }
    return;
}

fn StoreFarthestDepthMip1_0( iPxPos_4 : vec2<u32>,  fDepth_0 : f32)
{
    textureStore((rw_farthest_depth_mip1_0), (iPxPos_4), vec4<f32>((fDepth_0), 0, 0, 1));
    return;
}

fn LoadFrameInfo_0() -> vec4<f32>
{
    const _S5 : vec3<i32> = vec3<i32>(vec3<u32>(vec2<u32>(u32(0), u32(0)), u32(0)));
    return (textureLoad((previousFrameInfo_0), ((_S5)).xy, ((_S5)).z));
}

fn DeltaTime_0() -> f32
{
    return cbFSR3Upscaler_0.fDeltaTime_0;
}

fn ffxPow_0( x_3 : f32,  y_3 : f32) -> f32
{
    return pow(x_3, y_3);
}

fn ComputeAutoExposureFromLavg_0( Lavg_0 : f32) -> f32
{
    return 1.0f / (1.2000000476837158f * ffxPow_0(2.0f, log2(exp(Lavg_0) * 100.0f / 12.5f)));
}

fn StoreFrameInfo_0( fInfo_0 : vec4<f32>)
{
    textureStore((rw_frame_info_0), (vec2<u32>(u32(0), u32(0))), (fInfo_0));
    return;
}

fn SpdStore_0( pix_0 : vec2<i32>,  outValue_1 : vec4<f32>,  index_1 : u32,  slice_3 : u32)
{
    if(index_1 == u32(5))
    {
        StorePyramid_0(pix_0, outValue_1.xy, index_1);
    }
    else
    {
        if(index_1 == u32(0))
        {
            StoreFarthestDepthMip1_0(vec2<u32>(pix_0), outValue_1[i32(2)]);
        }
    }
    if(index_1 == (MipCount_0() - u32(1)))
    {
        if((all((pix_0 == vec2<i32>(i32(0), i32(0))))))
        {
            var frameInfo_0 : vec4<f32> = LoadFrameInfo_0();
            var fPrevLogLuma_0 : f32 = frameInfo_0[i32(1)];
            var fLogLuma_1 : f32;
            if(((frameInfo_0[i32(1)]) < 10000.0f))
            {
                fLogLuma_1 = ffxMax_1(0.0f, fPrevLogLuma_0 + (outValue_1[i32(0)] - fPrevLogLuma_0) * (1.0f - exp(- DeltaTime_0())));
            }
            else
            {
                fLogLuma_1 = outValue_1[i32(0)];
            }
            frameInfo_0[i32(0)] = ComputeAutoExposureFromLavg_0(fLogLuma_1);
            frameInfo_0[i32(1)] = fLogLuma_1;
            frameInfo_0[i32(2)] = outValue_1[i32(1)];
            StoreFrameInfo_0(frameInfo_0);
        }
    }
    return;
}

var<workgroup> spdIntermediateR_0 : array<array<f32, i32(16)>, i32(16)>;

var<workgroup> spdIntermediateG_0 : array<array<f32, i32(16)>, i32(16)>;

var<workgroup> spdIntermediateB_0 : array<array<f32, i32(16)>, i32(16)>;

var<workgroup> spdIntermediateA_0 : array<array<f32, i32(16)>, i32(16)>;

fn SpdStoreIntermediate_0( x_4 : u32,  y_4 : u32,  value_0 : vec4<f32>)
{
    spdIntermediateR_0[x_4][y_4] = value_0.x;
    spdIntermediateG_0[x_4][y_4] = value_0.y;
    spdIntermediateB_0[x_4][y_4] = value_0.z;
    spdIntermediateA_0[x_4][y_4] = value_0.w;
    return;
}

fn ffxSpdWorkgroupShuffleBarrier_0()
{
    workgroupBarrier();
    return;
}

fn SpdLoadIntermediate_0( x_5 : u32,  y_5 : u32) -> vec4<f32>
{
    return vec4<f32>(spdIntermediateR_0[x_5][y_5], spdIntermediateG_0[x_5][y_5], spdIntermediateB_0[x_5][y_5], spdIntermediateA_0[x_5][y_5]);
}

fn SpdReduceIntermediate_0( i0_1 : vec2<u32>,  i1_1 : vec2<u32>,  i2_1 : vec2<u32>,  i3_1 : vec2<u32>) -> vec4<f32>
{
    return SpdReduce4_0(SpdLoadIntermediate_0(i0_1.x, i0_1.y), SpdLoadIntermediate_0(i1_1.x, i1_1.y), SpdLoadIntermediate_0(i2_1.x, i2_1.y), SpdLoadIntermediate_0(i3_1.x, i3_1.y));
}

fn SpdDownsampleMips_0_1_LDS_0( x_6 : u32,  y_6 : u32,  workGroupID_0 : vec2<u32>,  localInvocationIndex_0 : u32,  mip_0 : u32,  slice_4 : u32)
{
    var _S6 : vec2<u32> = workGroupID_0.xy;
    var _S7 : vec2<i32> = vec2<i32>(_S6 * vec2<u32>(u32(64)));
    var _S8 : u32 = x_6 * u32(2);
    var _S9 : i32 = i32(_S8);
    var _S10 : u32 = y_6 * u32(2);
    var _S11 : i32 = i32(_S10);
    var _S12 : vec2<i32> = vec2<i32>(_S6 * vec2<u32>(u32(32)));
    var _S13 : i32 = i32(x_6);
    var _S14 : i32 = i32(y_6);
    var pix_1 : vec2<i32> = _S12 + vec2<i32>(_S13, _S14);
    var v_0 : array<vec4<f32>, i32(4)>;
    var _S15 : vec4<f32> = SpdReduceLoadSourceImage_0(vec2<u32>(_S7 + vec2<i32>(_S9, _S11)), slice_4);
    v_0[i32(0)] = _S15;
    SpdStore_0(pix_1, _S15, u32(0), slice_4);
    var _S16 : i32 = i32(_S8 + u32(32));
    var _S17 : i32 = i32(x_6 + u32(16));
    var pix_2 : vec2<i32> = _S12 + vec2<i32>(_S17, _S14);
    var _S18 : vec4<f32> = SpdReduceLoadSourceImage_0(vec2<u32>(_S7 + vec2<i32>(_S16, _S11)), slice_4);
    v_0[i32(1)] = _S18;
    SpdStore_0(pix_2, _S18, u32(0), slice_4);
    var _S19 : i32 = i32(_S10 + u32(32));
    var _S20 : i32 = i32(y_6 + u32(16));
    var pix_3 : vec2<i32> = _S12 + vec2<i32>(_S13, _S20);
    var _S21 : vec4<f32> = SpdReduceLoadSourceImage_0(vec2<u32>(_S7 + vec2<i32>(_S9, _S19)), slice_4);
    v_0[i32(2)] = _S21;
    SpdStore_0(pix_3, _S21, u32(0), slice_4);
    var pix_4 : vec2<i32> = _S12 + vec2<i32>(_S17, _S20);
    var _S22 : vec4<f32> = SpdReduceLoadSourceImage_0(vec2<u32>(_S7 + vec2<i32>(_S16, _S19)), slice_4);
    v_0[i32(3)] = _S22;
    SpdStore_0(pix_4, _S22, u32(0), slice_4);
    if((mip_0 <= u32(1)))
    {
        return;
    }
    var i_0 : u32 = u32(0);
    loop
    {
        if((i_0 < u32(4)))
        {
        }
        else
        {
            break;
        }
        var _S23 : u32 = i_0;
        SpdStoreIntermediate_0(x_6, y_6, v_0[_S23]);
        ffxSpdWorkgroupShuffleBarrier_0();
        if((localInvocationIndex_0 < u32(64)))
        {
            var _S24 : u32 = _S8 + u32(1);
            var _S25 : u32 = _S10 + u32(1);
            var _S26 : vec4<f32> = SpdReduceIntermediate_0(vec2<u32>(_S8, _S10), vec2<u32>(_S24, _S10), vec2<u32>(_S8, _S25), vec2<u32>(_S24, _S25));
            v_0[_S23] = _S26;
            SpdStore_0(vec2<i32>(_S6 * vec2<u32>(u32(16))) + vec2<i32>(i32(x_6 + i_0 % u32(2) * u32(8)), i32(y_6 + i_0 / u32(2) * u32(8))), _S26, u32(1), slice_4);
        }
        ffxSpdWorkgroupShuffleBarrier_0();
        i_0 = i_0 + u32(1);
    }
    if((localInvocationIndex_0 < u32(64)))
    {
        SpdStoreIntermediate_0(x_6, y_6, v_0[i32(0)]);
        var _S27 : u32 = x_6 + u32(8);
        SpdStoreIntermediate_0(_S27, y_6, v_0[i32(1)]);
        var _S28 : u32 = y_6 + u32(8);
        SpdStoreIntermediate_0(x_6, _S28, v_0[i32(2)]);
        SpdStoreIntermediate_0(_S27, _S28, v_0[i32(3)]);
    }
    return;
}

fn SpdDownsampleMips_0_1_0( x_7 : u32,  y_7 : u32,  workGroupID_1 : vec2<u32>,  localInvocationIndex_1 : u32,  mip_1 : u32,  slice_5 : u32)
{
    SpdDownsampleMips_0_1_LDS_0(x_7, y_7, workGroupID_1, localInvocationIndex_1, mip_1, slice_5);
    return;
}

fn SpdDownsampleMip_2_0( x_8 : u32,  y_8 : u32,  workGroupID_2 : vec2<u32>,  localInvocationIndex_2 : u32,  mip_2 : u32,  slice_6 : u32)
{
    if((localInvocationIndex_2 < u32(64)))
    {
        var _S29 : u32 = x_8 * u32(2);
        var _S30 : u32 = y_8 * u32(2);
        var _S31 : u32 = _S29 + u32(1);
        var _S32 : u32 = _S30 + u32(1);
        var v_1 : vec4<f32> = SpdReduceIntermediate_0(vec2<u32>(_S29, _S30), vec2<u32>(_S31, _S30), vec2<u32>(_S29, _S32), vec2<u32>(_S31, _S32));
        SpdStore_0(vec2<i32>(workGroupID_2.xy * vec2<u32>(u32(8))) + vec2<i32>(i32(x_8), i32(y_8)), v_1, mip_2, slice_6);
        SpdStoreIntermediate_0(_S29 + y_8 % u32(2), _S30, v_1);
    }
    return;
}

fn SpdDownsampleMip_3_0( x_9 : u32,  y_9 : u32,  workGroupID_3 : vec2<u32>,  localInvocationIndex_3 : u32,  mip_3 : u32,  slice_7 : u32)
{
    if((localInvocationIndex_3 < u32(16)))
    {
        var _S33 : u32 = x_9 * u32(4);
        var _S34 : u32 = y_9 * u32(4);
        var _S35 : u32 = _S33 + u32(2);
        var _S36 : u32 = _S34 + u32(2);
        var v_2 : vec4<f32> = SpdReduceIntermediate_0(vec2<u32>(_S33, _S34), vec2<u32>(_S35, _S34), vec2<u32>(_S33 + u32(1), _S36), vec2<u32>(_S35 + u32(1), _S36));
        SpdStore_0(vec2<i32>(workGroupID_3.xy * vec2<u32>(u32(4))) + vec2<i32>(i32(x_9), i32(y_9)), v_2, mip_3, slice_7);
        SpdStoreIntermediate_0(_S33 + y_9, _S34, v_2);
    }
    return;
}

fn SpdDownsampleMip_4_0( x_10 : u32,  y_10 : u32,  workGroupID_4 : vec2<u32>,  localInvocationIndex_4 : u32,  mip_4 : u32,  slice_8 : u32)
{
    if((localInvocationIndex_4 < u32(4)))
    {
        var _S37 : u32 = x_10 * u32(8);
        var _S38 : u32 = y_10 * u32(2);
        var _S39 : u32 = y_10 * u32(8);
        var _S40 : u32 = _S37 + u32(4);
        var _S41 : u32 = _S39 + u32(4);
        var v_3 : vec4<f32> = SpdReduceIntermediate_0(vec2<u32>(_S37 + _S38, _S39), vec2<u32>(_S40 + _S38, _S39), vec2<u32>(_S37 + u32(1) + _S38, _S41), vec2<u32>(_S40 + u32(1) + _S38, _S41));
        SpdStore_0(vec2<i32>(workGroupID_4.xy * vec2<u32>(u32(2))) + vec2<i32>(i32(x_10), i32(y_10)), v_3, mip_4, slice_8);
        SpdStoreIntermediate_0(x_10 + _S38, u32(0), v_3);
    }
    return;
}

fn SpdDownsampleMip_5_0( workGroupID_5 : vec2<u32>,  localInvocationIndex_5 : u32,  mip_5 : u32,  slice_9 : u32)
{
    if((localInvocationIndex_5 < u32(1)))
    {
        SpdStore_0(vec2<i32>(workGroupID_5.xy), SpdReduceIntermediate_0(vec2<u32>(u32(0), u32(0)), vec2<u32>(u32(1), u32(0)), vec2<u32>(u32(2), u32(0)), vec2<u32>(u32(3), u32(0))), mip_5, slice_9);
    }
    return;
}

fn SpdDownsampleNextFour_0( x_11 : u32,  y_11 : u32,  workGroupID_6 : vec2<u32>,  localInvocationIndex_6 : u32,  baseMip_0 : u32,  mips_1 : u32,  slice_10 : u32)
{
    if((mips_1 <= baseMip_0))
    {
        return;
    }
    ffxSpdWorkgroupShuffleBarrier_0();
    SpdDownsampleMip_2_0(x_11, y_11, workGroupID_6, localInvocationIndex_6, baseMip_0, slice_10);
    var _S42 : u32 = baseMip_0 + u32(1);
    if((mips_1 <= _S42))
    {
        return;
    }
    ffxSpdWorkgroupShuffleBarrier_0();
    SpdDownsampleMip_3_0(x_11, y_11, workGroupID_6, localInvocationIndex_6, _S42, slice_10);
    var _S43 : u32 = baseMip_0 + u32(2);
    if((mips_1 <= _S43))
    {
        return;
    }
    ffxSpdWorkgroupShuffleBarrier_0();
    SpdDownsampleMip_4_0(x_11, y_11, workGroupID_6, localInvocationIndex_6, _S43, slice_10);
    var _S44 : u32 = baseMip_0 + u32(3);
    if((mips_1 <= _S44))
    {
        return;
    }
    ffxSpdWorkgroupShuffleBarrier_0();
    SpdDownsampleMip_5_0(workGroupID_6, localInvocationIndex_6, _S44, slice_10);
    return;
}

fn SpdDownsample_0( workGroupID_7 : vec2<u32>,  localInvocationIndex_7 : u32,  mips_2 : u32,  numWorkGroups_1 : u32,  slice_11 : u32)
{
    var sub_xy_0 : vec2<u32> = ffxRemapForWaveReduction_0(localInvocationIndex_7 % u32(64));
    var x_12 : u32 = sub_xy_0.x + u32(8) * (((localInvocationIndex_7 >> (u32(6)))) % u32(2));
    var y_12 : u32 = sub_xy_0.y + u32(8) * ((localInvocationIndex_7 >> (u32(7))));
    SpdDownsampleMips_0_1_0(x_12, y_12, workGroupID_7, localInvocationIndex_7, mips_2, slice_11);
    SpdDownsampleNextFour_0(x_12, y_12, workGroupID_7, localInvocationIndex_7, u32(2), mips_2, slice_11);
    return;
}

fn SpdDownsample_1( workGroupID_8 : vec2<u32>,  localInvocationIndex_8 : u32,  mips_3 : u32,  numWorkGroups_2 : u32,  slice_12 : u32,  workGroupOffset_1 : vec2<u32>)
{
    SpdDownsample_0(workGroupID_8 + workGroupOffset_1, localInvocationIndex_8, mips_3, numWorkGroups_2, slice_12);
    return;
}

fn ComputeAutoExposure_0( WorkGroupId_0 : vec3<u32>,  LocalThreadIndex_0 : u32)
{
    SpdDownsample_1(WorkGroupId_0.xy, LocalThreadIndex_0, MipCount_0(), NumWorkGroups_0(), WorkGroupId_0.z, WorkGroupOffset_0());
    return;
}

@compute
@workgroup_size(256, 1, 1)
fn CS(@builtin(workgroup_id) WorkGroupId_1 : vec3<u32>, @builtin(local_invocation_index) LocalThreadIndex_1 : u32)
{
    ComputeAutoExposure_0(WorkGroupId_1, LocalThreadIndex_1);
    return;
}

